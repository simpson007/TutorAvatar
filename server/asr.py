"""One voiced segment per connection. Never save PCM or fetch weights in a request."""

import asyncio
import json
import logging
import os
import re
import shutil
import struct
import sys
from functools import lru_cache
from importlib.util import find_spec
from pathlib import Path

import numpy as np
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from realtime import ORIGINS

router = APIRouter()
RATE = 16000
MAX_BYTES = 15 * RATE * 2


def weights():
    custom = os.getenv("TUTOR_WHISPER")
    if custom:
        paths = [Path(custom).expanduser()]
    else:
        hub = Path(os.getenv("HF_HOME", Path.home() / ".cache/huggingface")) / "hub"
        paths = [
            p
            for model in ("whisper-large-v3-turbo", "whisper-small-mlx", "whisper-base-mlx")
            for p in sorted((hub / ("models--mlx-community--" + model) / "snapshots").glob("*"))
        ]
    for p in paths:
        if (p / "config.json").is_file() and any(
            (p / name).is_file() for name in ("weights.npz", "weights.safetensors")
        ):
            return p.resolve()
    return None


def interpreter():
    custom = os.getenv("TUTOR_ASR_PYTHON")
    if custom:
        path = Path(custom).expanduser()
        return str(path) if path.is_file() else None
    if find_spec("mlx_whisper"):
        return sys.executable
    cli = shutil.which("mlx_whisper")
    # Finder starts with a minimal PATH, unlike the interactive shell.
    candidates = [Path(cli)] if cli else []
    candidates.extend(
        sorted(
            Path("/Library/Frameworks/Python.framework/Versions").glob("3.*/bin/mlx_whisper"),
            reverse=True,
        )
    )
    for candidate in candidates:
        python = candidate.resolve().with_name("python3")
        if python.is_file():
            return str(python)
    return None


def installed():
    return bool(interpreter() and weights())


@lru_cache(maxsize=1)
def converter():
    from opencc import OpenCC

    return OpenCC("t2s")


def normalize(text):
    text = converter().convert(text).strip()
    text = re.sub(r"\s+", "", text)
    text = re.sub(r"(?<=[0-9])点(?=[0-9])", ".", text)
    # Keep ordinary Chinese numbers in prose. Normalize only spoken decimal literals.
    digits = "零一二三四五六七八九〇"
    table = str.maketrans(digits + "点", "01234567890.")
    text = re.sub(f"[{digits}0-9]+点[{digits}0-9]+", lambda m: m[0].translate(table), text)
    return text[:300]


class Recognizer:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.proc = None

    async def shutdown(self):
        p, self.proc = self.proc, None
        if p and p.returncode is None:
            p.stdin.close()
            try:
                await asyncio.wait_for(p.wait(), 2)
            except TimeoutError:
                if p.returncode is None:
                    p.kill()
                await p.wait()

    async def run(self, raw):
        async with self.lock:
            try:
                if not self.proc or self.proc.returncode is not None:
                    python = interpreter()
                    path = weights()
                    if not python or not path:
                        raise RuntimeError("local ASR not installed")
                    self.proc = await asyncio.create_subprocess_exec(
                        python,
                        "-I",
                        str(Path(__file__).with_name("voice_worker.py")),
                        str(path),
                        stdin=asyncio.subprocess.PIPE,
                        stdout=asyncio.subprocess.PIPE,
                    )
                p = self.proc
                p.stdin.write(struct.pack("<I", len(raw)) + raw)
                await p.stdin.drain()
                return json.loads(await p.stdout.readline())
            except (Exception, asyncio.CancelledError):
                # An abandoned response must never be read as the next utterance.
                await self.shutdown()
                raise


recognizer = Recognizer()


async def transcribe(raw):
    audio = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768
    if len(audio) < RATE // 4 or np.sqrt(np.mean(audio**2)) < 0.002:
        return ""
    text = normalize(await recognizer.run(raw))
    if not re.search(r"[\w\u4e00-\u9fff]", text) or re.search(
        "字幕组|字幕由|谢谢观看|感谢观看|请订阅", text
    ):
        return ""
    return text


@router.websocket("/ws/v1/voice")
async def listen(ws: WebSocket):
    if ws.headers.get("origin") not in ORIGINS:
        await ws.close(1008)
        return
    await ws.accept()
    if not installed():
        await ws.close(1013)
        return
    data = bytearray()
    partial = None
    threshold = RATE * 2 * 2

    async def preview(raw):
        value = await transcribe(raw)
        if value:
            await ws.send_json({"type": "asr.partial", "text": value})

    try:
        async with asyncio.timeout(45):
            while True:
                event = await asyncio.wait_for(ws.receive(), 8)
                if event["type"] == "websocket.disconnect":
                    return
                if event.get("text") == "end":
                    break
                chunk = event.get("bytes")
                if not chunk or len(chunk) % 640 or len(chunk) > 12800:
                    await ws.close(1002)
                    return
                if len(data) + len(chunk) > MAX_BYTES:
                    await ws.close(1009)
                    return
                data.extend(chunk)
                if len(data) >= threshold and (not partial or partial.done()):
                    if partial:
                        await partial
                    partial = asyncio.create_task(preview(bytes(data)))
                    threshold = len(data) + RATE * 2 * 2

            # Closing the microphone also cancels a queued or running final decode.
            async def finish():
                if partial:
                    await partial
                return await transcribe(bytes(data))

            final = asyncio.create_task(finish())
            disconnect = asyncio.create_task(ws.receive())
            try:
                done, _ = await asyncio.wait(
                    (final, disconnect), return_when=asyncio.FIRST_COMPLETED
                )
                if disconnect in done:
                    if disconnect.result()["type"] != "websocket.disconnect":
                        await ws.close(1002)
                    return
                await ws.send_json({"type": "asr.final", "text": final.result()})
                await ws.close()
            finally:
                for task in (final, disconnect):
                    task.cancel()
                await asyncio.gather(final, disconnect, return_exceptions=True)
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logging.warning("Voice processing error: %s", type(exc).__name__)
        if ws.client_state.name == "CONNECTED" and ws.application_state.name == "CONNECTED":
            await ws.close(1011)
    finally:
        if partial:
            partial.cancel()
            await asyncio.gather(partial, return_exceptions=True)
