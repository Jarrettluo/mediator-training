"""测试案例库 REST 端点:/api/cases/parse 与 POST /api/cases(LLM 打桩)。"""
import pytest
from unittest.mock import patch, AsyncMock

from backend import db, main as main_module
from backend.case_loader import CaseLoader
from backend.config import settings


@pytest.fixture
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "sqlite_path", str(tmp_path / "test.db"))
    db.init_db()
    yield
    db.reset_db()


def _ladder() -> str:
    return (
        "【立场】x\n"
        "【让步阶梯】第 1 级：a → b；\n第 2 级：c → d；\n第 3 级：e → f。\n"
        "【硬底线】g。\n【不许做的事】h。\n"
        "输出格式：口语化。\n【硬性约束】无点名不发言。"
    )


def _valid_case_payload() -> dict:
    return {
        "title": "上传案例", "summary": "摘要", "difficulty": "beginner",
        "difficulty_label": "初级", "estimated_minutes": 10, "tags": ["t"],
        "npcs": [
            {"npc_id": "consumer", "name": "王", "role_label": "消费者",
             "system_prompt": _ladder()},
            {"npc_id": "operator", "name": "陈", "role_label": "经营者",
             "system_prompt": _ladder()},
        ],
    }


# ---------- /api/cases/parse ----------

def test_parse_case_ok(authed_client, isolated_db):
    result = {"title": "解析结果", "npcs": []}
    with patch.object(main_module.llm, "parse_case", new=AsyncMock(return_value=result)):
        r = authed_client.post("/api/cases/parse", json={"text": "案情"})
    assert r.status_code == 200
    assert r.json()["title"] == "解析结果"


def test_parse_case_empty_422(authed_client, isolated_db):
    r = authed_client.post("/api/cases/parse", json={"text": "   "})
    assert r.status_code == 422


def test_parse_case_not_configured_503(authed_client, isolated_db):
    exc = main_module.llm.LLMNotConfiguredError("未配置")
    with patch.object(main_module.llm, "parse_case", new=AsyncMock(side_effect=exc)):
        r = authed_client.post("/api/cases/parse", json={"text": "x"})
    assert r.status_code == 503


def test_parse_case_llm_error_422(authed_client, isolated_db):
    exc = main_module.llm.LLMParseError("解析失败")
    with patch.object(main_module.llm, "parse_case", new=AsyncMock(side_effect=exc)):
        r = authed_client.post("/api/cases/parse", json={"text": "x"})
    assert r.status_code == 422


# ---------- POST /api/cases ----------

def test_create_case_generates_id(authed_client, isolated_db):
    r = authed_client.post("/api/cases", json=_valid_case_payload())
    assert r.status_code == 200
    case_id = r.json()["case_id"]
    assert case_id.startswith("case_")
    assert any(c.case_id == case_id for c in CaseLoader().list_all())


def test_create_case_with_explicit_id(authed_client, isolated_db):
    payload = _valid_case_payload()
    payload["case_id"] = "case_myown"
    r = authed_client.post("/api/cases", json=payload)
    assert r.status_code == 200
    assert r.json()["case_id"] == "case_myown"


def test_create_case_rejects_bad_payload(authed_client, isolated_db):
    r = authed_client.post("/api/cases", json={"title": "缺 npcs"})
    assert r.status_code == 422


def test_create_case_rejects_invalid_case_id(authed_client, isolated_db):
    payload = _valid_case_payload()
    payload["case_id"] = "bad id with spaces"
    r = authed_client.post("/api/cases", json=payload)
    assert r.status_code == 422


def test_create_case_conflict_409(authed_client, isolated_db):
    payload = _valid_case_payload()
    payload["case_id"] = "case_x"
    assert authed_client.post("/api/cases", json=payload).status_code == 200
    r2 = authed_client.post("/api/cases", json=payload)
    assert r2.status_code == 409


def test_create_case_records_uploaded_by(authed_client, isolated_db):
    """上传案例应把登录用户名记为上传人。"""
    r = authed_client.post("/api/cases", json=_valid_case_payload())
    assert r.status_code == 200
    case_id = r.json()["case_id"]
    assert db.get_case_from_db(case_id)["uploaded_by"] == settings.admin_username


def test_create_case_rejects_oversized_body_413(authed_client, isolated_db, monkeypatch):
    """请求体超过大小上限应返回 413,而非照单解析。"""
    monkeypatch.setattr(main_module, "MAX_PARSE_TEXT_BYTES", 100)
    r = authed_client.post("/api/cases", content=b"x" * 200,
                            headers={"content-type": "application/json"})
    assert r.status_code == 413


def test_create_case_rejects_oversized_system_prompt_422(authed_client, isolated_db, monkeypatch):
    """拼接进 LLM prompt 的 system_prompt 超限应返回 422。"""
    monkeypatch.setattr(main_module, "MAX_PROMPT_FIELD_BYTES", 100)
    payload = _valid_case_payload()
    payload["npcs"][0]["system_prompt"] = _ladder() + ("x" * 200)  # 含阶梯 + 超长
    r = authed_client.post("/api/cases", json=payload)
    assert r.status_code == 422
    assert "过大" in r.json()["detail"]


def test_get_case_returns_metadata_and_npc_demands(authed_client, isolated_db):
    """GET /api/cases/{id} 应返回上传人/来源 + NPC 的初始诉求与硬底线。"""
    payload = _valid_case_payload()
    payload["case_id"] = "case_meta"
    payload["npcs"][0]["initial_demand"] = "全额退款"
    payload["npcs"][0]["bottom_line"] = "退款一半"
    assert authed_client.post("/api/cases", json=payload).status_code == 200

    r = authed_client.get("/api/cases/case_meta")
    assert r.status_code == 200
    body = r.json()
    assert body["uploaded_by"] == settings.admin_username
    assert body["source"] == "imported"
    consumer = next(n for n in body["npcs"] if n["npc_id"] == "consumer")
    assert consumer["initial_demand"] == "全额退款"
    assert consumer["bottom_line"] == "退款一半"


def test_get_case_missing_404(authed_client, isolated_db):
    r = authed_client.get("/api/cases/nope")
    assert r.status_code == 404


# ---------- DELETE /api/cases/{case_id} ----------

def test_delete_case(authed_client, isolated_db):
    payload = _valid_case_payload()
    payload["case_id"] = "case_del"
    assert authed_client.post("/api/cases", json=payload).status_code == 200

    r = authed_client.delete("/api/cases/case_del")
    assert r.status_code == 200
    assert r.json() == {"deleted": "case_del"}
    assert db.get_case_from_db("case_del") is None


def test_delete_case_missing_404(authed_client, isolated_db):
    r = authed_client.delete("/api/cases/nope")
    assert r.status_code == 404