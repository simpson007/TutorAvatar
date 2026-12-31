import asyncio

import pytest
from inference import model
from library import library
from pydantic import ValidationError
from realtime import Question
from teaching import skill_of
from tutor import plan


def ask(text, **params):
    return asyncio.run(plan(Question(text=text, **params)))


def test_grade_review_and_switch_questions():
    grade = ask("大于", quiz=2)
    assert grade.engine == "retry" and not grade.board
    assert [s["name"] for s in grade.trace] == ["grade_answer", "review_progress"]
    assert grade.review["target"] == "末尾补零"
    review = ask("错题再练", attempts=grade.review["attempts"])
    assert [s["name"] for s in review.trace] == ["review_progress", "new_exercise"]
    assert review.quiz != 2 and skill_of(review.quiz) == "末尾补零"
    assert set(review.task) == {"left", "right"}
    assert ask("给个提示", quiz=review.quiz).review is None
    assert ask("查看答案", quiz=review.quiz).review is None
    assert ask("123", quiz=review.quiz).review is None


def test_window_and_recent_mistake_tiebreak():
    items = [{"quiz": 2, "answer": "<"}, {"quiz": 3, "answer": "<"}]
    result = ask("错题再练", attempts=items)
    assert result.review["target"] == "十分位比较"
    result = ask("小于", quiz=2, attempts=items)
    assert result.review["target"] == "末尾补零"
    items = [items[0]] + [{"quiz": 2, "answer": "="}] * 29
    result = ask("等于", quiz=2, attempts=items)
    assert (
        result.review["total"] == result.review["correct"] == 30
        and result.review["target"] is None
    )
    assert len(result.review["attempts"]) == 30
    assert ask("错题再练").review["total"] == 0


@pytest.mark.parametrize(
    "items",
    [
        [{"quiz": 0, "answer": "="}] * 31,
        [{"quiz": -1, "answer": ">"}],
        [{"quiz": 1, "answer": "hint"}],
        [{"quiz": 1, "answer": ">", "correct": True}],
    ],
)
def test_reject_malformed_attempts(items):
    with pytest.raises(ValidationError):
        Question(text="错题再练", attempts=items)


def test_constrained_classification_and_fallback(monkeypatch):
    async def stream(*args, **kwargs):
        yield "C"

    monkeypatch.setattr(model, "stream", stream)
    explicit = ask("我想练十分位相同的题")
    assert (
        skill_of(explicit.quiz) == "高位相同再往右"
        and explicit.trace[0]["name"] == "rule_skill"
    )
    natural = ask("我想练添上一个零大小不变的题")
    assert (
        skill_of(natural.quiz) == "末尾补零"
        and natural.trace[0]["name"] == "qwen_skill"
    )

    async def invalid(*args, **kwargs):
        yield "no such category"

    monkeypatch.setattr(model, "stream", invalid)
    result = ask("帮我练困难的题")
    assert result.trace[0]["status"] == "fallback" and result.engine == "exercise"
    assert result.trace[1]["name"] == "new_exercise"


def test_book_failure_is_not_a_freeform_answer(monkeypatch):
    monkeypatch.setattr(library, "ready", False)
    result = ask("什么是小数？", scope="book")
    assert result.engine == "unavailable" and not result.citation
    assert result.trace[0]["status"] == "unavailable"
    assert result.trace[0]["ms"] >= 0


def test_cancel_classification_does_not_issue_exercise(monkeypatch):
    async def run():
        started = asyncio.Event()

        async def delayed(*args, **kwargs):
            started.set()
            await asyncio.sleep(30)
            yield "C"

        monkeypatch.setattr(model, "stream", delayed)
        task = asyncio.create_task(plan(Question(text="我想练难一点的题")))
        await asyncio.wait_for(started.wait(), 2)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(run())
