"""From TutorAvatar/: server/.venv/bin/python scripts/check_mcp.py"""

import asyncio
import json
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def check():
    entry = Path(__file__).resolve().parents[1] / "server" / "teaching.py"
    params = StdioServerParameters(command=sys.executable, args=[str(entry)])
    async with stdio_client(params) as streams, ClientSession(*streams) as session:
        init = await session.initialize()
        names = sorted(t.name for t in (await session.list_tools()).tools)
        assert names == [
            "compare_decimals",
            "grade_answer",
            "new_exercise",
            "review_progress",
            "search_materials",
        ]

        async def call(name, **args):
            result = await session.call_tool(name, args)
            assert not result.isError and result.structuredContent is not None, name
            return result.structuredContent

        compare = await call("compare_decimals", left="0.08", right="0.8")
        assert compare["board"]["sign"] == "<"
        task = await call("new_exercise", skill="末尾补零", exclude=2)
        assert task["quiz"] != 2 and "sign" not in task
        grade = await call("grade_answer", quiz=task["quiz"], answer="=")
        assert grade["engine"] == "correct"
        review = await call(
            "review_progress",
            attempts=[
                {"quiz": 2, "answer": "<"},
                {"quiz": task["quiz"], "answer": "="},
            ],
        )
        assert review["target"] == "末尾补零" and review["correct"] == 1
        book = await call("search_materials", query="为什么小数末尾可以补零？")
        assert book["status"] == "unavailable" or (
            book["status"] == "hit" and book["citation"]["quote"]
        )
        invalid = await session.call_tool("grade_answer", {"quiz": -1, "answer": "="})
        assert invalid.isError
        print(
            json.dumps(
                {
                    "protocol": init.protocolVersion,
                    "tools": names,
                    "comparison": compare["board"],
                    "grade": grade["engine"],
                    "review": review["target"],
                    "search": book["status"],
                    "invalid_quiz_rejected": True,
                },
                ensure_ascii=False,
                indent=2,
            )
        )


if __name__ == "__main__":
    asyncio.run(check())
