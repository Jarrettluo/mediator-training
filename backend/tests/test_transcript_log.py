"""测试 TranscriptLog"""
import asyncio
import pytest
from backend.transcript_log import TranscriptLog, TranscriptEntry
from backend.db import init_db, reset_db, create_session_row, get_session, get_session_transcript


@pytest.fixture(autouse=True)
def setup_db(tmp_path, monkeypatch):
    """每个测试前重置 DB"""
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("SQLITE_PATH", str(db_path))
    # reset_db 使用 settings 中的路径, 需要让 settings 重新读取
    from importlib import reload
    from backend import config
    reload(config)
    from backend import db
    reload(db)
    reset_db()
    init_db()
    yield


def make_entry(round_num, role, text, npc_id=None):
    return TranscriptEntry(
        round=round_num,
        role=role,
        text=text,
        timestamp=0.0,
        npc_id=npc_id,
    )


def test_append_to_memory():
    """append 应加入内存列表"""
    log = TranscriptLog("sess_001")
    log.append(make_entry(1, "mediator", "我是调解员"))
    log.append(make_entry(1, "consumer", "我要退款", npc_id="consumer"))
    assert len(log.entries) == 2


def test_append_persists_to_sqlite():
    """append 应写入 SQLite"""
    log = TranscriptLog("sess_001")
    create_session_row("sess_001", "case_test")
    log.append(make_entry(1, "consumer", "我要退款", npc_id="consumer"))
    # 验证 SQLite 中有数据
    rows = get_session_transcript("sess_001")
    assert len(rows) == 1
    assert rows[0]["text"] == "我要退款"


def test_get_summary_for_npc_excludes_self():
    """get_summary_for_npc 应排除该 NPC 自己的发言"""
    log = TranscriptLog("sess_001")
    log.append(make_entry(1, "mediator", "请消费者发言"))
    log.append(make_entry(1, "consumer", "我是王女士", npc_id="consumer"))
    log.append(make_entry(1, "operator", "我是陈总", npc_id="operator"))

    summary_consumer = log.get_summary_for_npc("consumer")
    assert "王女士" not in summary_consumer  # 不应包含自己
    assert "陈总" in summary_consumer  # 应包含对方
    assert "调解员" in summary_consumer or "请消费者" in summary_consumer


def test_freeze_writes_session_metadata():
    """freeze 应在 sessions 表标记 ended_at"""
    create_session_row("sess_002", "case_test")
    log = TranscriptLog("sess_002")
    log.append(make_entry(1, "consumer", "我要退款", npc_id="consumer"))
    log.freeze(final_round=3)

    row = get_session("sess_002")
    assert row is not None
    assert row["current_round"] == 3
    assert row["ended_at"] is not None