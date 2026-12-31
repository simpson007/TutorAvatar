"""Single-course local prototype. Optional local model, no cloud account."""

import asyncio
import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

import asr
from course import TRACKS
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from inference import model
from library import library
from library_api import router as library_router
from pydantic import BaseModel, ConfigDict, StringConstraints
from realtime import router

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app):
    try:
        await asyncio.to_thread(library.start)
    except Exception:
        logger.exception("Knowledge service offline; continuing with local classroom")
    try:
        yield
    finally:
        await asr.recognizer.shutdown()
        await model.close()


app = FastAPI(title="TutorAvatar • Local classroom", version="0.5.0", lifespan=lifespan)
app.include_router(router)
app.include_router(library_router)
app.include_router(asr.router)
MEDIA = Path(__file__).parent / "media"


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
    ]


def clips():
    try:
        entries = json.loads((MEDIA / "clips.json").read_text())
        if len(entries) == len(TRACKS) and all(
            (MEDIA / f"{i}.pcm").stat().st_size == c["samples"] * 2
            for i, c in enumerate(entries)
        ):
            return entries
    except (OSError, ValueError, KeyError):
        pass
    raise HTTPException(503, "请先运行 server/prepare.py 生成本地语音")


@app.get("/health/live")
def live():
    return {"ok": True, "mode": "local" if model.installed() else "mock"}


@app.get("/health/ready")
def ready():
    return {"clips": len(clips()), "voice": asr.installed(), "library": library.ready}


@app.get("/api/v1/lesson")
def lesson():
    return {
        "rate": 24000,
        "mode": "local" if model.installed() else "mock",
        "clips": clips(),
        "voice": asr.installed(),
        "library": library.ready,
    }


@app.get("/api/v1/audio/{index}")
def audio(index: int):
    if not 0 <= index < len(TRACKS):
        raise HTTPException(404)
    clips()
    return FileResponse(MEDIA / f"{index}.pcm", media_type="application/octet-stream")


@app.post("/api/v1/ask")
def ask(question: Question):
    # Match only the supplied exercises. Do not guess answers to unrelated arithmetic.
    text = "".join(question.text.split())
    patterns = [
        (6, 1, ("练习答案", "公布答案", "看答案", "4.06和4.6", "4.6和4.06")),
        (5, 1, ("出一道", "练习", "考考", "出题")),
        (4, 2, ("补零", "补0", "末尾", "去掉零", "加零", "3.20")),
        (3, 1, ("位数", "数字多", "更长")),
        (1, 1, ("3.14和3.2", "3.2和3.14", "3.14与3.2", "十分位是")),
        (0, 0, ("对齐", "小数点")),
        (7, 1, ("比大小", "比较小数", "比较大小", "怎么比", "如何比", "从哪一位")),
    ]
    for clip, chapter, words in patterns:
        if any(word in text for word in words):
            return {
                "clip": clip,
                "chapter": chapter,
                "answer": "".join(TRACKS[clip][1]),
            }
    return {
        "clip": None,
        "chapter": None,
        "answer": "这道题暂时不在本节示例里。可以问我“小数怎么比大小？”或“为什么可以补零？”。",
    }
