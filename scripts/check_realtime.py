"""One local smoke run. Only synthetic prompts, no user history."""

import asyncio
import json
import struct
from time import perf_counter
from uuid import UUID, uuid4

from websockets.asyncio.client import connect


async def sample(sid, text, history):
    turn = str(uuid4())
    frames = samples = deltas = 0
    answer = ""
    first_text = first_frame = stream = engine = None
    ended = False
    async with connect(
        "ws://127.0.0.1:5177/ws/v1/sessions/" + sid, origin="http://127.0.0.1:5177"
    ) as ws:
        start = perf_counter()
        await ws.send(
            json.dumps(
                dict(
                    v=1,
                    type="user.question",
                    session_id=sid,
                    turn_id=turn,
                    payload=dict(text=text, history=history),
                )
            )
        )
        async for raw in ws:
            ms = round((perf_counter() - start) * 1000, 1)
            if isinstance(raw, bytes):
                magic, v, flags, uid, seq, offset, count = struct.unpack(
                    "<2sBB16sIII", raw[:32]
                )
                assert (magic, v, flags, uid, seq, offset) == (
                    b"TA",
                    1,
                    0,
                    stream,
                    frames,
                    samples,
                )
                assert 0 < count <= 2400 and len(raw) == 32 + count * 2
                if not frames:
                    first_frame = ms
                frames += 1
                samples += count
                continue
            event = json.loads(raw)
            assert (event["turn_id"], event["session_id"]) == (turn, sid)
            k, p = event["type"], event["payload"]
            if k == "turn.accepted":
                engine = p["engine"]
            elif k == "reply.delta":
                if not deltas:
                    first_text = ms
                deltas += 1
                answer += p["text"]
            elif k == "tts.start":
                stream = UUID(p["stream_id"]).bytes
            elif k == "tts.end":
                assert p["total_samples"] == samples and p["last_seq"] == frames - 1
                ended = True
            elif k == "turn.completed":
                assert answer and ended and frames and p["mode"] == "audio"
                print(
                    json.dumps(
                        dict(
                            engine=engine,
                            text=text,
                            answer=answer,
                            deltas=deltas,
                            frames=frames,
                            samples=samples,
                            first_text_ms=first_text,
                            first_frame_ms=first_frame,
                            completed_ms=ms,
                        ),
                        ensure_ascii=False,
                    ),
                    flush=True,
                )
                return dict(q=text, a=answer)
        raise RuntimeError("incomplete turn")


async def main():
    sid = str(uuid4())
    history = []
    for question in (
        "用零花钱的例子解释一下小数末尾的零？",
        "刚才说的是什么例子？",
        "0.08和0.8谁更大？",
    ):
        async with asyncio.timeout(105):
            history.append(await sample(sid, question, history))


if __name__ == "__main__":
    asyncio.run(main())
