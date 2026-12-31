"""Bounded classroom orchestration. At most two MCP calls, no free-form dispatch."""

import asyncio
import logging
import re
from contextlib import aclosing
from dataclasses import dataclass, field
from time import perf_counter

from inference import comparison_pair, model, route
from mcp.shared.memory import create_connected_server_and_client_session
from teaching import EXERCISES, SKILLS, server, sign_of

logger = logging.getLogger(__name__)


@dataclass
class Plan:
    engine: str
    exact: str | None = None
    board: dict | None = None
    citation: dict | None = None
    quiz: int | None = None
    gesture: str | None = None
    trace: list = field(default_factory=list)
    review: dict | None = None
    task: dict | None = None


def action(text, current):
    if re.fullmatch("错题再练|针对薄弱点出题|复习错题|再练薄弱点|帮我复习错题", text):
        return "review"
    if re.match("我想练|帮我练|我想专练|专项练习", text):
        return "custom"
    if re.search("出一道|考考我|再来一题|来道题|开始练习|换一题", text):
        return "new"
    if current is None:
        return None
    if re.search("提示|不会|不知道|怎么比", text):
        return "hint"
    if text in ("看答案", "公布答案", "查看答案", "答案是什么"):
        return "solution"
    a, b = EXERCISES[current]
    aliases = {
        ">": (">", "大", "大于", "左边大", "第一个大", a + "大", a + "更大"),
        "<": ("<", "小", "小于", "右边大", "第二个大", b + "大", b + "更大"),
        "=": ("=", "相等", "等于", "一样大", "一样"),
    }
    if sign_of(a, b) != "=":
        aliases[">"] += (a,)
        aliases["<"] += (b,)
    for symbol, values in aliases.items():
        if text in values or text in (a + symbol + b, a + values[2] + b):
            return symbol
    if re.fullmatch(r"[0-9.<>＝=]+", text):
        return "invalid"


async def choose_skill(text):
    prompt = (
        "你是小学数学练习分类器。根据学生的练习要求只输出一个大写字母，不要说明。"
        "A=十分位不同；B=十分位相同，继续比较百分位或千分位；"
        "C=小数末尾补零或去零；D=未指定、混合练习。"
    )
    result = ""
    async with (
        asyncio.timeout(25),
        aclosing(model.stream(text, [], prompt=prompt)) as chunks,
    ):
        async for chunk in chunks:
            result += chunk
            if len(result) > 8:
                break
    key = result.strip().upper()
    if key not in ("A", "B", "C", "D"):
        raise ValueError("invalid skill")
    return None if key == "D" else SKILLS[ord(key) - ord("A")]


class TeachingPath:
    def __init__(self):
        self.trace = []

    async def call(self, client, name, **args):
        start = perf_counter()
        status = "error"
        try:
            result = await client.call_tool(name, args)
            if result.isError or not isinstance(result.structuredContent, dict):
                raise ValueError("tool failed")
            data = result.structuredContent
            status = data.get("status", "ok")
            return data
        finally:
            self.trace.append(
                {
                    "name": name,
                    "status": status,
                    "ms": round(1000 * (perf_counter() - start), 2),
                }
            )

    async def custom(self, text):
        start = perf_counter()
        for pattern, skill in (
            ("补零|去零|末尾.*零", "末尾补零"),
            ("百分位|千分位|十分位(相同|一样)", "高位相同再往右"),
            ("十分位", "十分位比较"),
        ):
            if re.search(pattern, text):
                self.trace.append(
                    {
                        "name": "rule_skill",
                        "status": "ok",
                        "ms": round(1000 * (perf_counter() - start), 2),
                    }
                )
                return skill
        try:
            skill = await choose_skill(text)
            status = "ok"
        except Exception:
            logger.exception("Skill classification failed; switching to mixed practice")
            status = "fallback"
            skill = None
        self.trace.append(
            {
                "name": "qwen_skill",
                "status": status,
                "ms": round(1000 * (perf_counter() - start), 2),
            }
        )
        return skill

    async def run(self, q, op, pair):
        history = [a.model_dump() for a in q.attempts]
        skill = await self.custom(q.text) if op == "custom" else None
        async with create_connected_server_and_client_session(server) as client:
            if op in ("new", "custom", "review"):
                review = None
                exclude = q.quiz
                if op == "review":
                    review = await self.call(
                        client, "review_progress", attempts=history
                    )
                    review["attempts"] = history
                    skill = review["target"]
                    if exclude is None and history:
                        exclude = history[-1]["quiz"]
                place = None
                if op == "custom" and skill == "高位相同再往右":
                    place = next((p for p in ("千分位", "百分位") if p in q.text), None)
                task = await self.call(
                    client, "new_exercise", skill=skill, exclude=exclude, place=place
                )
                prefix = ""
                if op == "review":
                    prefix = (
                        "再练一道同类题。" if skill else "还没有错题，先练一道综合题。"
                    )
                if op == "custom" and self.trace[0]["status"] == "fallback":
                    prefix = "暂时没确定题型，先练一道综合题。"
                return Plan(
                    "exercise",
                    prefix + task["exact"],
                    quiz=task["quiz"],
                    gesture="handup",
                    task={"left": task["left"], "right": task["right"]},
                    review=review,
                )
            if op:
                grade = await self.call(client, "grade_answer", quiz=q.quiz, answer=op)
                result = Plan(**grade)
                if op in ("<", "=", ">"):
                    attempts = (history + [{"quiz": q.quiz, "answer": op}])[-30:]
                    result.review = await self.call(
                        client,
                        "review_progress",
                        attempts=attempts,
                    )
                    result.review["attempts"] = attempts
                return result
            if pair:
                data = await self.call(
                    client, "compare_decimals", left=pair[0], right=pair[1]
                )
                return Plan("decimal", **data, gesture="index")
            query = q.text
            if (
                q.history
                and re.match("那|为什么[呢？?。]*$|能再|刚才|它|这个|举例", query)
                and len(query) < 14
            ):
                query = q.history[-1].q + " " + query
            data = await self.call(client, "search_materials", query=query)
            if data["status"] == "unavailable":
                return Plan(
                    "unavailable", "教材库暂时没有连接，请启动知识库服务后重试。"
                )
            if not data.get("citation"):
                return Plan(
                    "missing",
                    "当前教材没有覆盖这个问题。你可以导入相关讲义，或换个问题。",
                )
            return Plan("rag", citation=data["citation"], gesture="index")


async def plan(question):
    text = re.sub(r"[，,。！!？?\s]", "", question.text)
    pair = comparison_pair(question)
    op = None if pair else action(text, question.quiz)
    if op == "invalid":
        result = Plan("retry", "请选择大于、小于或等于，再试一次。", quiz=question.quiz)
    elif not op and not pair and question.scope != "book":
        return Plan(*route(question))
    else:
        path = TeachingPath()
        try:
            async with asyncio.timeout(32):
                result = await path.run(question, op, pair)
        except Exception:
            logger.exception("Teaching plan failed")
            result = Plan(
                "unavailable", "本次教学工具未完成，请重试。", quiz=question.quiz
            )
        result.trace = path.trace
    if result.quiz is not None and not result.task:
        a, b = EXERCISES[result.quiz]
        result.task = {"left": a, "right": b}
    return result
