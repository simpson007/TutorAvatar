import asyncio
import struct
import threading
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app import app
from inference import comparison, model, operands
import speech

client = TestClient(app)
session = str(uuid4())
url = "/ws/v1/sessions/" + session
headers = {"origin": "http://127.0.0.1:5177"}


def request(text, history=None):
    return dict(
        v=1,
        session_id=session,
        turn_id=str(uuid4()),
        type="user.question",
        payload={"text": text, "history": history or []},
    )


def test_comparison():
    assert "一样大" in comparison(*operands("3.2和3.20哪个大？"))
    assert "百分位" in comparison(*operands("1.201和1.22谁更大"))
    assert "10大于9.999" in comparison(*operands("10和9.999"))
    assert operands("0.1和0.2的和是多少？") is None
    assert speech.spoken("[[rate 1]]0.06<0.6") == "零点零六小于零点六"


def test_frame_contract(monkeypatch):
    async def synthesize(text):
        return b"\x01\x00" * 2401

    monkeypatch.setattr(speech, "synthesize", synthesize)
    with client.websocket_connect(url, headers=headers) as ws:
        ws.send_json(request("0.08和0.8"))
        accepted = ws.receive_json()["payload"]
        assert accepted["engine"] == "decimal"
        assert accepted["board"] == dict(left="0.08", right="0.8", sign="<")
        assert ws.receive_json()["type"] == "avatar.action"
        assert "小于" in ws.receive_json()["payload"]["text"]
        stream = UUID(ws.receive_json()["payload"]["stream_id"])
        offset = 0
        for seq in range(6):
            cue = ws.receive_json()["payload"]
            assert cue["seq"] == seq and cue["stream_id"] == str(stream)
            if seq % 2:
                assert not cue["marks"]
            else:
                assert cue["marks"][0]["start_sample"] == offset
                assert cue["marks"][0]["duration_samples"] == 2401
            data = ws.receive_bytes()
            count = 1 if seq % 2 else 2400
            assert struct.unpack("<2sBB16sIII", data[:32]) == (
                b"TA",
                1,
                0,
                stream.bytes,
                seq,
                offset,
                count,
            )
            assert len(data) == 32 + 2 * count
            offset += count
        assert ws.receive_json()["payload"] == dict(
            stream_id=str(stream), last_seq=5, total_samples=offset
        )
        assert ws.receive_json()["payload"]["mode"] == "audio"


def test_degrade_keeps_history_and_text(monkeypatch):
    history = [{"q": "上一问", "a": "上一答"}]

    async def stream(text, past):
        assert past == history
        yield "讲讲3."
        yield "14。"
        yield "再试一次。"

    async def fail(text):
        assert text == "讲讲3.14。"
        raise TimeoutError()

    monkeypatch.setattr(model, "stream", stream)
    monkeypatch.setattr(speech, "synthesize", fail)
    with client.websocket_connect(url, headers=headers) as ws:
        ws.send_json(request("继续", history))
        events = [ws.receive_json() for _ in range(6)]
        assert (
            "".join(e["payload"]["text"] for e in events if e["type"] == "reply.delta")
            == "讲讲3.14。再试一次。"
        )
        assert [e["payload"]["code"] for e in events if e["type"] == "tts.degraded"] == [
            "TTS_TIMEOUT"
        ]
        assert events[-1]["payload"]["mode"] == "text"


def test_interrupt_cancels_both_tasks(monkeypatch):
    started = threading.Event()
    stopped = []

    async def stream(text, past):
        try:
            yield "第一句。"
            await asyncio.sleep(30)
        finally:
            stopped.append("model")

    async def speak(text):
        try:
            started.set()
            await asyncio.sleep(30)
        finally:
            stopped.append("voice")

    monkeypatch.setattr(model, "stream", stream)
    monkeypatch.setattr(speech, "synthesize", speak)
    with client.websocket_connect(url, headers=headers) as ws:
        data = request("继续")
        ws.send_json(data)
        assert ws.receive_json()["type"] == "turn.accepted"
        assert ws.receive_json()["type"] == "reply.delta"
        assert started.wait(2)
        ws.send_json({**data, "type": "user.interrupt", "payload": {}})
        assert ws.receive_json()["type"] == "turn.interrupted"
        assert sorted(stopped) == ["model", "voice"]


def test_bad_input():
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(url, headers={"origin": "https://example.org"}):
            pass
    for data in [request(" "), request("a" * 301), request("q", [{"q": "q", "a": "a"}] * 4)]:
        with client.websocket_connect(url, headers=headers) as ws:
            ws.send_json(data)
            with pytest.raises(WebSocketDisconnect) as err:
                ws.receive_json()
            assert err.value.code == 1002
