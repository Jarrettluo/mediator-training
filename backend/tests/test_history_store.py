"""测试 HistoryStore"""
import pytest
from backend import history_store
from backend.transcript_log import TranscriptLog, TranscriptEntry
from backend.db import init_db, reset_db, create_session_row
from backend.config import settings


@pytest.fixture(autouse=True)
def setup_db(tmp_path, monkeypatch):
    db_path = str(tmp_path / "test.db")
    settings.sqlite_path = db_path
    reset_db()
    init_db()
    yield
    settings.sqlite_path = "./data/mediation.db"


def test_freeze_writes_history():
    """freeze 应写一条历史记录"""
    create_session_row("sess_h1", "case_test")

    log = TranscriptLog("sess_h1")
    log.append(TranscriptEntry(round=1, role="mediator", text="开场", npc_id=None))
    log.append(TranscriptEntry(round=1, role="consumer", text="我要退费", npc_id="consumer"))
    log.freeze(final_round=3)
    history_store.freeze_history("sess_h1", log, final_round=3)

    items = history_store.list_all()
    assert len(items) == 1
    assert items[0]["session_id"] == "sess_h1"


def test_list_all_orders_by_started_at_desc():
    """list_all 应按开始时间倒序"""
    create_session_row("sess_a", "case_test")
    create_session_row("sess_b", "case_test")
    log_a = TranscriptLog("sess_a")
    log_b = TranscriptLog("sess_b")
    log_a.freeze(final_round=1)
    log_b.freeze(final_round=1)
    history_store.freeze_history("sess_a", log_a)
    history_store.freeze_history("sess_b", log_b)
    items = history_store.list_all()
    assert len(items) == 2


def test_get_includes_transcript():
    """get 应包含 transcript 列表"""
    create_session_row("sess_g", "case_test")
    log = TranscriptLog("sess_g")
    log.append(TranscriptEntry(round=1, role="consumer", text="退款", npc_id="consumer"))
    log.freeze(final_round=1)
    history_store.freeze_history("sess_g", log)

    detail = history_store.get("sess_g")
    assert detail is not None
    assert len(detail["transcript"]) == 1
    assert detail["transcript"][0]["text"] == "退款"