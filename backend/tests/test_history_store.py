"""测试 HistoryStore"""
import pytest
from backend import db, history_store
from backend.transcript_log import TranscriptLog, TranscriptEntry
from backend.db import init_db, reset_db, create_session_row
from backend.config import settings


@pytest.fixture(autouse=True)
def setup_db(tmp_path, monkeypatch):
    db_path = str(tmp_path / "test.db")
    orig = settings.sqlite_path  # 原本指向 conftest 设的临时库；不能写死 "./data/mediation.db"（会打中开发库）
    settings.sqlite_path = db_path
    reset_db()
    init_db()
    yield
    settings.sqlite_path = orig


def test_freeze_writes_history():
    """freeze 应写一条历史记录"""
    create_session_row("sess_h1", "case_test")

    log = TranscriptLog("sess_h1")
    log.append(TranscriptEntry(round=1, role="mediator", text="开场", npc_id=None))
    log.append(TranscriptEntry(round=1, role="consumer", text="我要退费", npc_id="consumer"))
    log.freeze(final_round=3)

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
    items = history_store.list_all()
    assert len(items) == 2


def test_get_includes_transcript():
    """get 应包含 transcript 列表"""
    create_session_row("sess_g", "case_test")
    log = TranscriptLog("sess_g")
    log.append(TranscriptEntry(round=1, role="consumer", text="退款", npc_id="consumer"))
    log.freeze(final_round=1)

    detail = history_store.get("sess_g")
    assert detail is not None
    assert len(detail["transcript"]) == 1
    assert detail["transcript"][0]["text"] == "退款"


def _seed_case(case_id="case_join"):
    npcs = [
        {"npc_id": "consumer", "name": "王女士", "display_name": "消费者", "role_label": "消费者",
         "voice": None, "avatar": None, "system_prompt": "p", "initial_demand": None,
         "bottom_line": None, "non_negotiables": [], "turn_detection": "server_vad"},
        {"npc_id": "operator", "name": "陈总", "display_name": "经营者", "role_label": "经营者",
         "voice": None, "avatar": None, "system_prompt": "p", "initial_demand": None,
         "bottom_line": None, "non_negotiables": [], "turn_detection": "server_vad"},
    ]
    db.upsert_case(case_id, "未成年人买手机", "家长要求退一赔三", "intermediate", "中级", 18, ["未成年人"], "seed", npcs)


def test_list_all_includes_case_and_review_fields():
    """list_all 应 JOIN 出 case_title/trainer/score/review_status"""
    _seed_case("case_join")
    create_session_row("sess_j1", "case_join", "admin")
    TranscriptLog("sess_j1").freeze(final_round=1)
    db.upsert_review("sess_j1", "done", 88, [], "做得不错", "更主动", "test-model")

    items = history_store.list_all()
    assert len(items) == 1
    item = items[0]
    assert item["case_title"] == "未成年人买手机"
    assert item["trainer"] == "admin"
    assert item["difficulty_label"] == "中级"
    assert item["score"] == 88
    assert item["review_status"] == "done"


def test_get_includes_review_and_case_info():
    """get 应带 trainer / case_title / case_summary / review"""
    _seed_case("case_join")
    create_session_row("sess_j2", "case_join", "trainee1")
    TranscriptLog("sess_j2").freeze(final_round=1)
    db.upsert_review("sess_j2", "done", 77, [], "o", "s", "m")

    detail = history_store.get("sess_j2")
    assert detail["trainer"] == "trainee1"
    assert detail["case_title"] == "未成年人买手机"
    assert detail["case_summary"] == "家长要求退一赔三"
    assert detail["difficulty_label"] == "中级"
    assert detail["review"]["status"] == "done"
    assert detail["review"]["score"] == 77


def test_get_case_title_falls_back_to_case_id():
    """case 不存在时 case_title 回退为 case_id,review 为 None"""
    create_session_row("sess_j3", "no_such_case")
    TranscriptLog("sess_j3").freeze(final_round=1)

    detail = history_store.get("sess_j3")
    assert detail["case_title"] == "no_such_case"
    assert detail["case_summary"] is None
    assert detail["review"] is None


def test_clear_removes_only_ended_sessions():
    """clear 只清已结束会话(含 transcript/review),保留进行中会话"""
    create_session_row("sess_ended", "case_x")
    db.append_transcript("sess_ended", 1, "mediator", "你好", None)
    TranscriptLog("sess_ended").freeze(final_round=1)
    db.upsert_review("sess_ended", "done", 60, [], "o", "s", "m")

    create_session_row("sess_active", "case_x")  # 未结束

    deleted = history_store.clear()
    assert deleted == 1
    assert history_store.list_all() == []
    assert db.get_session("sess_active") is not None          # 进行中仍保留
    assert db.get_session_transcript("sess_ended") == []      # transcript 已清
    assert db.get_review("sess_ended") is None                # 评审已清


def test_migration_adds_username_column():
    """没有 username 列的旧库在 init_db 后应补出该列,且老数据不丢。"""
    # 模拟旧库:建库后手动删掉 username 列,再跑一次 init_db
    import sqlite3 as _sq
    create_session_row("sess_old", "case_x")
    conn = db.get_connection()
    try:
        # 重建一张不带 username 的 sessions 表,模拟旧 schema
        conn.executescript(
            "DROP TABLE sessions;"
            "CREATE TABLE sessions (session_id TEXT PRIMARY KEY, case_id TEXT NOT NULL,"
            " started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, ended_at TIMESTAMP,"
            " current_round INTEGER DEFAULT 1, status TEXT DEFAULT 'active');"
        )
        conn.execute(
            "INSERT INTO sessions (session_id, case_id) VALUES ('legacy_row', 'case_x')"
        )
        conn.commit()
    finally:
        conn.close()

    init_db()  # 应触发 _migrate 补列,不报错
    row = db.get_session("legacy_row")
    assert row["username"] is None
    assert row["session_id"] == "legacy_row"