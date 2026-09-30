"""测试 cases/case_npcs 表的 CRUD。"""
import pytest

from backend import db
from backend.config import settings


@pytest.fixture
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "sqlite_path", str(tmp_path / "test.db"))
    db.init_db()
    yield
    db.reset_db()


def _npcs():
    return [
        {
            "npc_id": "consumer", "name": "王女士", "display_name": "消费者",
            "role_label": "消费者", "voice": None, "avatar": None,
            "system_prompt": "p", "initial_demand": None, "bottom_line": None,
            "non_negotiables": ["不退钱"], "turn_detection": "server_vad",
        },
        {
            "npc_id": "operator", "name": "陈总", "display_name": "经营者",
            "role_label": "经营者", "voice": None, "avatar": None,
            "system_prompt": "p", "initial_demand": None, "bottom_line": None,
            "non_negotiables": [], "turn_detection": "server_vad",
        },
    ]


def test_upsert_and_list(isolated_db):
    db.upsert_case("c1", "标题", "摘要", "beginner", "初级", 10, ["a", "b"], "imported", _npcs(), uploaded_by="admin")
    cases = db.list_cases_from_db()
    assert len(cases) == 1
    c = cases[0]
    assert c["case_id"] == "c1"
    assert c["tags"] == ["a", "b"]
    assert c["source"] == "imported"
    assert c["uploaded_by"] == "admin"
    assert [n["npc_id"] for n in c["npcs"]] == ["consumer", "operator"]
    assert c["npcs"][0]["non_negotiables"] == ["不退钱"]


def test_upsert_preserves_uploaded_by_on_overwrite(isolated_db):
    """/覆盖(如重启 re-seed)不得改动最初的上传人。"""
    db.upsert_case("c1", "标题", "摘要", "beginner", "初级", 10, [], "imported", _npcs(), uploaded_by="alice")
    db.upsert_case("c1", "新标题", "新摘要", "advanced", "高级", 20, [], "seed", _npcs())
    c = db.list_cases_from_db()[0]
    assert c["uploaded_by"] == "alice"


def test_upsert_idempotent_overwrite(isolated_db):
    db.upsert_case("c1", "标题", "摘要", "beginner", "初级", 10, [], "imported", _npcs())
    db.upsert_case("c1", "新标题", "新摘要", "advanced", "高级", 20, ["x"], "seed", _npcs()[:1])
    cases = db.list_cases_from_db()
    assert len(cases) == 1
    c = cases[0]
    assert c["title"] == "新标题"
    assert c["source"] == "seed"
    assert [n["npc_id"] for n in c["npcs"]] == ["consumer"]  # 旧 NPC 已删


def test_get_and_delete(isolated_db):
    db.upsert_case("c1", "标题", "摘要", "beginner", "初级", 10, [], "imported", _npcs())
    assert db.get_case_from_db("c1")["case_id"] == "c1"
    assert db.get_case_from_db("nope") is None
    db.delete_case_from_db("c1")
    assert db.get_case_from_db("c1") is None
    assert db.list_cases_from_db() == []