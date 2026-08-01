"""测试 FastAPI 主应用 + WebSocket"""
import asyncio
import json
import pytest
from fastapi.testclient import TestClient
from unittest.mock import AsyncMock, MagicMock, patch
from backend.main import app
from backend.case_loader import CaseConfig, NpcConfig
from backend import main as main_module
from backend import session_manager as sm_module
from backend import case_loader as cl_module


@pytest.fixture
def sample_case_config():
    return CaseConfig(
        case_id="case_test",
        title="测试案件",
        summary="测试",
        difficulty="beginner",
        difficulty_label="初级",
        estimated_minutes=10,
        tags=[],
        npcs={
            "consumer": NpcConfig("consumer", "王女士", "消费者", "王女士", "v1", None, "你是消费者"),
            "operator": NpcConfig("operator", "陈总", "经营者", "陈总", "v2", None, "你是经营者"),
            "evaluator": NpcConfig("evaluator", "评委", None, "评委", None, None, "你是评委", always_silent=True, turn_detection="null"),
        },
        rounds=[],
    )


@pytest.fixture(autouse=True)
def mock_session_manager(sample_case_config, mock_settings, tmp_path, monkeypatch):
    """注入 mock SessionManager (同时替换 main 模块引用)"""
    # 重置并初始化 DB,避免测试间数据污染
    from backend.db import init_db, reset_db
    reset_db()
    init_db()

    mock_sm = MagicMock()
    mock_sm.create = AsyncMock(return_value="sess_test_001")
    mock_sm.get = MagicMock(return_value=MagicMock(
        session_id="sess_test_001",
        case_config=sample_case_config,
        npc_sessions={},
    ))
    mock_sm.end = AsyncMock()
    sm_module.session_manager = mock_sm
    main_module.session_manager = mock_sm
    yield
    # 恢复原始单例(避免污染其他测试)
    import backend.session_manager as _sm
    main_module.session_manager = _sm.session_manager


def test_health_endpoint():
    """/api/health 应返回 ok"""
    client = TestClient(app)
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_list_cases():
    """/api/cases 应返回案例列表"""
    with patch.object(cl_module.CaseLoader, "list_all", return_value=[
        MagicMock(case_id="c1", title="测试1", summary="x", difficulty="beginner",
                  difficulty_label="初级", estimated_minutes=10, tags=[], rounds=[],
                  npcs={})
    ]):
        client = TestClient(app)
        r = client.get("/api/cases")
        assert r.status_code == 200
        data = r.json()
        assert len(data) == 1
        assert data[0]["case_id"] == "c1"


def test_create_session(sample_case_config):
    """POST /api/sessions 应创建 session"""
    with patch.object(cl_module.CaseLoader, "load", return_value=sample_case_config):
        client = TestClient(app)
        r = client.post("/api/sessions", json={"case_id": "case_test"})
        assert r.status_code == 200
        data = r.json()
        assert "session_id" in data