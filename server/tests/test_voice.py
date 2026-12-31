import asyncio
import threading

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import asr
from app import app

client = TestClient(app)
path = "/ws/v1/voice"
headers = {"origin": "http://127.0.0.1:5177"}


def test_silence_and_normalization():
    assert asyncio.run(asr.transcribe(bytes(32000))) == ""
    assert asr.normalize("三點一四 和 0点8 哪個大？") == "3.14和0.8哪个大？"
    assert asr.normalize("先對齊小數點。") == "先对齐小数点。"


def test_interim_then_one_final(monkeypatch):
    monkeypatch.setattr(asr, "installed", lambda: True)
    sizes = []

    async def decode(raw):
        sizes.append(len(raw))
        return "小数" if len(raw) == 64000 else "小数怎么比？"

    monkeypatch.setattr(asr, "transcribe", decode)
    with client.websocket_connect(path, headers=headers) as socket:
        for _ in range(5):
            socket.send_bytes(bytes(12800))
        assert socket.receive_json() == dict(type="asr.partial", text="小数")
        socket.send_bytes(bytes(640))
        socket.send_text("end")
        assert socket.receive_json() == dict(type="asr.final", text="小数怎么比？")
        assert socket.receive()["code"] == 1000
    assert sizes == [64000, 64640]


def test_disconnect_cancels_final_decode(monkeypatch):
    monkeypatch.setattr(asr, "installed", lambda: True)
    started, cancelled = threading.Event(), threading.Event()

    async def decode(raw):
        started.set()
        try:
            await asyncio.sleep(30)
        finally:
            cancelled.set()

    monkeypatch.setattr(asr, "transcribe", decode)
    with client.websocket_connect(path, headers=headers) as socket:
        socket.send_bytes(bytes(640))
        socket.send_text("end")
        assert started.wait(2)
        socket.close()
        assert cancelled.wait(2)


def test_bad_audio_and_limits(monkeypatch):
    monkeypatch.setattr(asr, "installed", lambda: True)
    monkeypatch.setattr(asr, "MAX_BYTES", 1280)
    for size, code in [(639, 1002), (1920, 1009), (13440, 1002)]:
        with client.websocket_connect(path, headers=headers) as socket:
            socket.send_bytes(bytes(size))
            assert socket.receive()["code"] == code


def test_origin_and_missing_model(monkeypatch):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(path, headers={"origin": "https://example.org"}):
            pass
    monkeypatch.setattr(asr, "installed", lambda: False)
    with client.websocket_connect(path, headers=headers) as socket:
        assert socket.receive()["code"] == 1013
