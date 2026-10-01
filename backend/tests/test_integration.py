"""端到端集成测试 - 启动服务 + 完整流程

覆盖 REST API 全链路 + WebSocket 握手 + 消息路由
"""
import asyncio
import json
import pytest
import base64
from fastapi.testclient import TestClient
from unittest.mock import AsyncMock, MagicMock, patch
from backend.main import app
from backend import session_manager as sm_module
from backend import main as main_module
from backend.case_loader import CaseConfig, NpcConfig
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
            "operator": NpcConfig("operator", "陈总", "经营者", "经营者", "v2", None, "你是经营者"),
        },
    )


@pytest.fixture(autouse=True)
def mock_session_manager(sample_case_config, mock_settings, tmp_path, monkeypatch):
    """注入 mock SessionManager"""
    from backend.db import init_db, reset_db
    reset_db()
    init_db()

    mock_sm = MagicMock()
    mock_sm.create = AsyncMock(return_value="sess_integration_001")
    mock_session = MagicMock()
    mock_session.session_id = "sess_integration_001"
    mock_session.case_config = sample_case_config
    mock_session.npc_sessions = {"consumer": MagicMock(npc_id="consumer"),
                                  "operator": MagicMock(npc_id="operator")}
    mock_session.owner_uid = "admin"
    mock_session.ever_connected = False
    # get() 返回 None 表示 session 不存在(未知 session_id 场景)
    def get_side_effect(sid):
        if sid == "sess_integration_001":
            return mock_session
        return None
    mock_sm.get = MagicMock(side_effect=get_side_effect)
    mock_sm.end = AsyncMock()
    sm_module.session_manager = mock_sm
    main_module.session_manager = mock_sm
    yield
    import backend.session_manager as _sm
    main_module.session_manager = _sm.session_manager


def test_full_flow_create_session(sample_case_config, authed_client):
    """完整流程:健康检查 → 创建 session → 历史查询"""
    with patch.object(cl_module.CaseLoader, "load", return_value=sample_case_config):
        client = authed_client

        # 1. 健康检查
        r = client.get("/api/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        # 2. 创建 session
        r = client.post("/api/sessions", json={"case_id": "case_test"})
        assert r.status_code == 200
        session_id = r.json()["session_id"]
        assert session_id

        # 3. 查询历史
        r = client.get("/api/history")
        assert r.status_code == 200
        assert isinstance(r.json(), list)


def test_websocket_session_started(sample_case_config, authed_client, auth_token):
    """WebSocket 握手应立即收到 session_started"""
    with patch.object(cl_module.CaseLoader, "load", return_value=sample_case_config):
        client = authed_client

        # 创建 session
        r = client.post("/api/sessions", json={"case_id": "case_test"})
        session_id = r.json()["session_id"]

        cookie_name, token = auth_token
        with client.websocket_connect(f"/ws/{session_id}", cookies={cookie_name: token}) as ws:
            msg = ws.receive_json()
            assert msg["type"] == "session_started"
            assert msg["session_id"] == session_id
            assert "case" in msg
            assert "npcs" in msg
            npc_ids = [n["npc_id"] for n in msg["npcs"]]
            assert "consumer" in npc_ids
            assert "operator" in npc_ids


def test_websocket_rejects_unknown_session(auth_token):
    """未知 session_id 应立即被拒绝"""
    client = TestClient(app)
    cookie_name, token = auth_token
    with client.websocket_connect("/ws/sess_nonexistent_xyz", cookies={cookie_name: token}) as ws:
        msg = ws.receive_json()
        assert msg["type"] == "error"
        assert "not found" in msg["message"].lower()


def test_websocket_rejects_non_owner():
    """非创建者连接会话(越权) → 4403 关闭,在 accept 之前拒绝。"""
    from starlette.testclient import WebSocketDisconnect
    from backend.auth import create_session_token, COOKIE_NAME
    from backend.config import settings
    from backend.db import create_user

    attacker_uid = create_user("13900000000", "irrelevant", "篡改者")
    token = create_session_token(settings.session_secret, attacker_uid)
    client = TestClient(app)
    client.cookies.set(COOKIE_NAME, token)

    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect("/ws/sess_integration_001"):
            pass
    assert exc_info.value.code == 4403
