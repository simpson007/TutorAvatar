"""One local context shared by successive, isolated turns."""

import asyncio
import json
import re
import shutil
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from course import TRACKS

ROOT = Path(__file__).resolve().parent.parent
WORKER = ROOT / "local-model" / "worker.mjs"
PROMPT = (
    "你是小知老师，教四年级小数大小比较。联系前面的对话回答最新问题。"
    "只用简体中文口语，直接回答，最多三句短句，不用标题、Markdown、LaTeX。"
    "提问练习时只出一道题，先不给答案。无关的问题请引导回本课。"
    "注意：比较小数时先比整数部分，再从十分位起向右逐位比较。"
    "只在小数部分的末尾添零或去零，大小不变。追问优先使用上一轮的具体数字。"
)


def operands(text: str) -> tuple[str, str] | None:
    """Answer explicit two-number questions exactly, without floating point rounding."""
    m = re.fullmatch(
        r"(?:请问|请|帮我|老师|比较一下|比较|比一比|看看|，|,)*"
        r"([0-9]{1,6}(?:\.[0-9]{1,6})?)(?:和|与|、|,|，|还是|跟)"
        r"([0-9]{1,6}(?:\.[0-9]{1,6})?)[，,]?"
        r"(?:(?:谁|哪一个|哪个)(?:更|比较)?[大小]|比较大小|比大小|怎么比(?:较)?|一样大吗)?[？?。！!]*",
        "".join(text.split()),
    )
    return m.groups() if m else None


def comparison(a: str, b: str) -> str:
    x, y = Decimal(a), Decimal(b)
    if x == y:
        return f"{a}和{b}一样大。小数点对齐，末尾补齐零，每一位都相同。"
    conclusion = a + ("大于" if x > y else "小于") + b + "。"
    if int(x) != int(y):
        return (
            conclusion + f"先看整数部分，分别是{int(x)}和{int(y)}，已经能分出大小了。"
        )
    digits = [s.partition(".")[2].ljust(6, "0") for s in (a, b)]
    for name, i, j in zip(
        ("十分", "百分", "千分", "万分", "十万分", "百万分"), *digits
    ):
        if i != j:
            return (
                conclusion
                + f"小数点对齐，从左往右看。最先不同的是{name}位，分别是{i}和{j}。"
            )


def comparison_pair(question):
    text = question.text
    pair = operands(text)
    if (
        not pair
        and question.history
        and re.fullmatch(
            r"(?:那|那么|请问)?(?:为什么呢?|怎么判断的|怎么比的|刚才比的是哪两个数)[？?。]*",
            text,
        )
    ):
        pair = operands(question.history[-1].q)
    return pair


def route(question):
    text = question.text
    # Curated facts for common misconceptions. Keep these distinct from generated answers.
    if not re.search("[0-9]", text) and re.search("末尾.*零|补零|去零", text):
        if re.search("钱|元|角|分币", text):
            return (
                "course",
                "比如1.5元就是1元5角。写成1.50元，只是多写了0分，所以钱数没有变。",
                None,
            )
        if "为什么" in text:
            return (
                "course",
                "小数末尾补一个零，只是多写了一个数位，这一位表示零。比如3.2和3.20，两个十分之一就是二十个百分之一。",
                None,
            )
    if text.rstrip("？?") == "小数位数越多就越大吗":
        return "course", "".join(TRACKS[3][1]), None
    return "qwen", None, None


class LocalModel:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.proc = None

    def installed(self):
        return bool(
            shutil.which("node")
            and (ROOT / ".runtime/tutor.gguf").is_file()
            and (WORKER.parent / "node_modules/node-llama-cpp").is_dir()
        )

    async def close(self):
        p, self.proc = self.proc, None
        if p and p.returncode is None:
            p.kill()
            await p.communicate()

    async def start(self):
        if not self.proc or self.proc.returncode is not None:
            if not self.installed():
                raise RuntimeError("model not installed")
            self.proc = await asyncio.create_subprocess_exec(
                "node",
                str(WORKER),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
            )
            if not json.loads(await self.proc.stdout.readline()).get("ready"):
                raise RuntimeError("model not ready")
        return self.proc

    async def stream(self, question, history, prompt=PROMPT):
        async with self.lock:
            uid = str(uuid4())
            p = None
            try:
                async with asyncio.timeout(60):
                    p = await self.start()
                    data = {
                        "id": uid,
                        "question": question,
                        "history": history,
                        "prompt": prompt,
                    }
                    p.stdin.write((json.dumps(data) + "\n").encode())
                    await p.stdin.drain()
                    while True:
                        item = json.loads(await p.stdout.readline())
                        if item.get("id") != uid:
                            continue  # late chunk after cancellation
                        if item.get("error"):
                            raise RuntimeError("inference failed")
                        if item.get("done"):
                            return
                        if item.get("text"):
                            yield item["text"]
            except (asyncio.CancelledError, GeneratorExit):
                if p and p.returncode is None and not p.stdin.is_closing():
                    p.stdin.write(
                        (json.dumps({"id": uid, "cancel": True}) + "\n").encode()
                    )
                else:
                    await self.close()
                raise
            except Exception:
                await self.close()
                raise


model = LocalModel()
