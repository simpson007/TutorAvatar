import asyncio
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from library import library
from realtime import ORIGINS


def check(request: Request):
    if request.headers.get("x-tutor") != "classroom" or (
        request.headers.get("origin") and request.headers["origin"] not in ORIGINS
    ):
        raise HTTPException(403, "请从本机课堂访问。")
    if not library.ready:
        raise HTTPException(503, "请启动本地教材库。")


router = APIRouter(prefix="/api/v1", dependencies=[Depends(check)])


@router.get("/materials")
def catalog():
    return library.catalog()


@router.post("/materials")
async def upload(request: Request, name: str = Query(min_length=1, max_length=120)):
    name = Path(name).name
    if not name or any(ord(c) < 32 for c in name):
        raise HTTPException(422, "文件名不正确。")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 5 * 1024**2:
            raise HTTPException(413, "请上传 5 MB 以内的文件。")
        data.extend(chunk)
    try:
        return await asyncio.to_thread(library.add, name, bytes(data))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.delete("/materials/{key}")
def delete(key: str):
    if not library.delete(key):
        raise HTTPException(404, "资料不存在或属于内置课件。")
    return {"ok": True}


@router.get("/sessions/{session}/turns")
def history(session: UUID):
    return library.history(session)


@router.delete("/sessions/{session}/turns")
def clear(session: UUID):
    library.clear(session)
    return {"ok": True}
