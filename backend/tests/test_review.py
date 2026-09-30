"""测试 AI 评审模块(review.py)。LLM 调用打桩,不真实联网。"""
import asyncio
import json

import httpx
import pytest
from unittest.mock import AsyncMock, patch

from backend import db, llm, review
from backend.config import settings


@pytest.fixture
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "sqlite_path", str(tmp_path / "test.db"))
    db.init_db()
    yield
    db.reset_db()


def _valid_review_json() -> str:
    return json.dumps({
        "score": 88,
        "dimensions": [
            {"name": "立场把握", "score": 90, "comment": "抓住诉求"},
            {"name": "让步推进", "score": 85, "comment": ""},
            {"name": "沟通与中立", "score": 82, "comment": ""},
            {"name": "结案推进", "score": 95, "comment": "促成一致"},
        ],
        "opinion": "整体做得不错。",
        "suggestions": "可更主动给方案。",
    }, ensure_ascii=False)


def _review_result() -> dict:
    return {
        "score": 88,
        "dimensions": [
            {"name": "立场把握", "score": 90, "comment": "抓住诉求"},
            {"name": "让步推进", "score": 85, "comment": ""},
            {"name": "沟通与中立", "score": 82, "comment": ""},
            {"name": "结案推进", "score": 95, "comment": "促成一致"},
        ],
        "opinion": "整体做得不错。",
        "suggestions": "可更主动给方案。",
    }


def _seed_session(session_id: str, with_mediator: bool = True) -> None:
    db.create_session_row(session_id, "case_x", "admin")
    db.append_transcript(session_id, 1, "consumer", "我要退款", "consumer")
    if with_mediator:
        db.append_transcript(session_id, 1, "mediator", "我们先核实订单", None)
    db.end_session(session_id, 1)


# ---------- _normalize ----------

def test_normalize_ok():
    out = review._normalize(json.loads(_valid_review_json()))
    assert out["score"] == 88
    assert [d["name"] for d in out["dimensions"]] == ["立场把握", "让步推进", "沟通与中立", "结案推进"]
    assert out["opinion"] == "整体做得不错。"


def test_normalize_missing_dimension():
    data = json.loads(_valid_review_json())
    data["dimensions"] = data["dimensions"][:2]  # 缺后两个维度
    with pytest.raises(llm.LLMParseError, match="缺少维度"):
        review._normalize(data)


def test_normalize_bad_score():
    data = json.loads(_valid_review_json())
    data["score"] = 200
    with pytest.raises(llm.LLMParseError, match="0~100"):
        review._normalize(data)


def test_normalize_missing_opinion():
    data = json.loads(_valid_review_json())
    data["opinion"] = ""
    with pytest.raises(llm.LLMParseError, match="opinion"):
        review._normalize(data)


# ---------- score_session ----------

@pytest.mark.asyncio
async def test_score_session_not_configured(monkeypatch):
    monkeypatch.setattr(settings, "llm_base_url", "")
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "llm_model", "")
    with pytest.raises(llm.LLMNotConfiguredError):
        await review.score_session({}, [{"role": "mediator", "text": "你好"}])


@pytest.mark.asyncio
async def test_score_session_retries_then_succeeds(monkeypatch):
    monkeypatch.setattr(settings, "llm_base_url", "https://api.example.com")
    monkeypatch.setattr(settings, "llm_api_key", "sk-test")
    monkeypatch.setattr(settings, "llm_model", "test-model")
    mock = AsyncMock(side_effect=["not json", _valid_review_json()])
    with patch.object(review.llm, "_chat", mock):
        result = await review.score_session({}, [{"role": "mediator", "text": "你好"}])

    assert result["score"] == 88
    assert mock.await_count == 2


@pytest.mark.asyncio
async def test_score_session_retries_then_fails(monkeypatch):
    monkeypatch.setattr(settings, "llm_base_url", "https://api.example.com")
    monkeypatch.setattr(settings, "llm_api_key", "sk-test")
    monkeypatch.setattr(settings, "llm_model", "test-model")
    mock = AsyncMock(side_effect=["bad", "still bad"])
    with patch.object(review.llm, "_chat", mock):
        with pytest.raises(llm.LLMParseError):
            await review.score_session({}, [{"role": "mediator", "text": "你好"}])
    assert mock.await_count == 2


# ---------- run_review ----------

@pytest.mark.asyncio
async def test_run_review_skips_without_mediator_speech(isolated_db):
    _seed_session("sess_a", with_mediator=False)
    with patch.object(review.llm, "is_configured", return_value=True), \
            patch.object(review, "score_session", new=AsyncMock()) as m:
        await review.run_review("sess_a")
    m.assert_not_awaited()
    assert db.get_review("sess_a") is None


@pytest.mark.asyncio
async def test_run_review_skips_when_llm_not_configured(isolated_db):
    _seed_session("sess_b", with_mediator=True)
    with patch.object(review.llm, "is_configured", return_value=False), \
            patch.object(review, "score_session", new=AsyncMock()) as m:
        await review.run_review("sess_b")
    m.assert_not_awaited()
    assert db.get_review("sess_b") is None


@pytest.mark.asyncio
async def test_run_review_writes_done(isolated_db):
    _seed_session("sess_c", with_mediator=True)
    with patch.object(review.llm, "is_configured", return_value=True), \
            patch.object(review, "score_session", new=AsyncMock(return_value=_review_result())):
        await review.run_review("sess_c")

    r = db.get_review("sess_c")
    assert r["status"] == "done"
    assert r["score"] == 88
    assert len(r["dimensions"]) == 4
    assert r["opinion"] == "整体做得不错。"


@pytest.mark.asyncio
async def test_run_review_writes_failed_on_parse_error(isolated_db):
    _seed_session("sess_d", with_mediator=True)
    with patch.object(review.llm, "is_configured", return_value=True), \
            patch.object(review, "score_session", new=AsyncMock(side_effect=llm.LLMParseError("bad"))):
        await review.run_review("sess_d")

    assert db.get_review("sess_d")["status"] == "failed"


@pytest.mark.asyncio
async def test_run_review_idempotent_when_done(isolated_db):
    _seed_session("sess_e", with_mediator=True)
    db.upsert_review("sess_e", "done", 77, [], "o", "s", "m")
    with patch.object(review.llm, "is_configured", return_value=True), \
            patch.object(review, "score_session", new=AsyncMock()) as m:
        await review.run_review("sess_e")
    m.assert_not_awaited()


@pytest.mark.asyncio
async def test_run_review_writes_failed_on_transport_error(isolated_db):
    """LLM transport 错误(httpx)应落 failed,而非停 pending 永久「评分中」。"""
    _seed_session("sess_t", with_mediator=True)
    with patch.object(review.llm, "is_configured", return_value=True), \
            patch.object(review.llm, "_chat", new=AsyncMock(side_effect=httpx.ConnectError("boom"))):
        await review.run_review("sess_t")

    assert db.get_review("sess_t")["status"] == "failed"


@pytest.mark.asyncio
async def test_schedule_review_dedupes_concurrent_calls(isolated_db):
    """并发触发同一会话的评审,LLM 只被调一次,避免双倍成本。"""
    review._in_flight.clear()
    _seed_session("sess_race", with_mediator=True)

    call_count = 0
    started = asyncio.Event()

    async def slow_chat(system, messages):
        nonlocal call_count
        call_count += 1
        started.set()
        await asyncio.sleep(0.1)
        return _valid_review_json()

    with patch.object(review.llm, "is_configured", return_value=True), \
            patch.object(review.llm, "_chat", new=slow_chat):
        review.schedule_review("sess_race")
        review.schedule_review("sess_race")
        await started.wait()
        while review._in_flight:  # 等第一次完成并 discard
            await asyncio.sleep(0.01)

    assert call_count == 1
    assert db.get_review("sess_race")["status"] == "done"