import asyncio
from decimal import Decimal
from io import BytesIO

import pytest
from app import app
from fastapi.testclient import TestClient
from inference import model
from library import library
from materials import rerank, split
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from realtime import Question, generate
from teaching import EXERCISES
from tutor import plan


def test_pdf_locator_and_whitespace():
    out = BytesIO()
    writer = PdfWriter()
    for text in ("Apples", "Oranges"):
        page = writer.add_blank_page(200, 200)
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
        )
        stream = DecodedStreamObject()
        stream.set_data(f"BT /F1 12 Tf 20 30 Td ({text}) Tj ET".encode())
        page[NameObject("/Contents")] = stream
    writer.write(out)
    assert split("handout.pdf", out.getvalue()) == [
        ("第 1 页 · 段 1", "Apples"),
        ("第 2 页 · 段 1", "Oranges"),
    ]


def test_markdown_sections_and_long_text():
    pieces = split("one.md", ("# 第一课\n开始\n## 小测\n" + "问" * 650).encode())
    assert [len(x[1]) for x in pieces] == [2, 320, 320, 10]
    assert pieces[-1][0] == "小测 · 段 3"
    assert split("demo.txt", b"a  b")[0][1] == "a b"


@pytest.mark.parametrize(
    "name,data",
    [
        ("abc.md", b""),
        ("doc.txt", b"\xff"),
        ("scan.pdf", b"bad"),
        ("a.zip", b"abc"),
        ("doc.md", b"a" * (5 * 1024**2 + 1)),
    ],
)
def test_bad_import(name, data):
    with pytest.raises(ValueError):
        split(name, data)


def test_scope_and_origin(monkeypatch):
    client = TestClient(app)
    monkeypatch.setattr(library, "ready", False)
    assert (
        client.get("/api/v1/materials", headers={"X-Tutor": "classroom"}).status_code
        == 503
    )
    assert (
        client.post(
            "/api/v1/materials?name=a.md",
            headers={"X-Tutor": "classroom", "origin": "https://example.org"},
        ).status_code
        == 403
    )
    assert client.get("/api/v1/materials").status_code == 403


def test_ranking_and_missing():
    candidate = {
        "terms": ["末尾", "补零"],
        "similarity": 0.71,
        "locator": "末尾补零",
        "title": "课本",
        "document_id": "one",
        "quote": "原文",
    }
    other = dict(
        candidate, terms=["天气"], locator="天气", similarity=0.75, document_id="two"
    )
    assert rerank("为什么末尾可以补零？", [candidate, other])["document_id"] == "one"
    assert rerank("今天买什么？", [candidate, other]) is None


def test_no_hit_no_model(monkeypatch):
    monkeypatch.setattr(library, "ready", True)
    monkeypatch.setattr(library, "search", lambda query: None)
    result = asyncio.run(plan(Question(text="天气如何？", scope="book")))
    assert result.engine == "missing" and result.exact and not result.citation


def test_citation_declared_before_delta(monkeypatch):
    monkeypatch.setattr(library, "ready", True)
    monkeypatch.setattr(
        library,
        "search",
        lambda q: {
            "ref_id": "1",
            "document_id": "a",
            "title": "讲义",
            "locator": "段 1",
            "quote": "星沙瓶实验需要37毫升溶液。",
        },
    )

    async def stream(text, history, prompt):
        assert "37毫升" in text and not history
        yield "需要37毫升溶液。"

    monkeypatch.setattr(model, "stream", stream)
    events = []

    async def send(event, **payload):
        events.append((event, payload))

    async def run():
        q = Question(text="需要多少？", scope="book")
        await generate(q, await plan(q), send, asyncio.Queue())

    asyncio.run(run())
    assert events[0][0] == "reply.citation" and events[-1][0] == "reply.delta"
    assert events[-1][1]["ref_ids"] == [events[0][1]["ref_id"]]


def test_practice_all_answers():
    for index, (left, right) in enumerate(EXERCISES):

        def ask(text, index=index):
            return asyncio.run(plan(Question(text=text, quiz=index)))

        assert ask("给个提示").quiz == index
        answer = (
            "="
            if Decimal(left) == Decimal(right)
            else ">"
            if Decimal(left) > Decimal(right)
            else "<"
        )
        for sign in "<=>":
            turn = ask(sign)
            if sign == answer:
                assert (
                    turn.gesture == "thumbup"
                    and turn.board["sign"] == sign
                    and turn.quiz is None
                )
            else:
                assert (
                    turn.engine == "retry" and turn.board is None and turn.quiz == index
                )
        assert ask("查看答案").board["sign"] == answer
        assert ask("换一题").quiz != index
    assert asyncio.run(plan(Question(text="给个提示"))).engine == "qwen"
