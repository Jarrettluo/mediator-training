"""测试 SessionManager"""
import asyncio
import pytest
import uuid
from unittest.mock import AsyncMock, MagicMock, patch
from backend.session_manager import SessionManager, Session
from backend.case_loader import CaseConfig, NpcConfig, RoundConfig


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
            "consumer": NpcConfig(
                npc_id="consumer", name="王女士", display_name="消费者",
                role_label="王女士", voice="v1", avatar=None, system_prompt="你是消费者",
            ),
            "operator": NpcConfig(
                npc_id="operator", name="陈总", display_name="经营者",
                role_label="陈总", voice="v2", avatar=None, system_prompt="你是经营者",
            ),
            "evaluator": NpcConfig(
                npc_id="evaluator", name="评委", display_name=None,
                role_label="评委", voice=None, avatar=None, system_prompt="你是评委",
                always_silent=True, turn_detection="null",
            ),
        },
        rounds=[],
    )


@pytest.mark.asyncio
async def test_create_session_returns_session_id(sample_case_config, mock_settings):
    """create 应返回 session_id"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        MockNpc.return_value.start = AsyncMock()
        sm = SessionManager()
        session_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test")
        assert isinstance(session_id, str)
        assert len(session_id) > 0


@pytest.mark.asyncio
async def test_create_session_creates_three_npc_sessions(sample_case_config, mock_settings):
    """create 应创建 3 个 NpcSession(consumer/operator/evaluator)"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        MockNpc.return_value.start = AsyncMock()
        sm = SessionManager()
        session_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test")
        # 应被调用 3 次
        assert MockNpc.call_count == 3


@pytest.mark.asyncio
async def test_get_returns_session(sample_case_config, mock_settings):
    """get 应返回 Session 对象"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        MockNpc.return_value.start = AsyncMock()
        sm = SessionManager()
        session_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test")
        session = sm.get(session_id)
        assert session is not None
        assert session.session_id == session_id


@pytest.mark.asyncio
async def test_get_unknown_returns_none(mock_settings):
    """get 不存在 session_id 应返回 None"""
    sm = SessionManager()
    assert sm.get("nonexistent") is None


@pytest.mark.asyncio
async def test_end_closes_npc_sessions(sample_case_config, mock_settings):
    """end 应关闭所有 NpcSession"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        npc_instance = MagicMock()
        npc_instance.start = AsyncMock()
        npc_instance.close = AsyncMock()
        MockNpc.return_value = npc_instance

        sm = SessionManager()
        session_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test")
        await sm.end(session_id)

        # 3 个 NPC 都应被 close
        assert npc_instance.close.await_count == 3
        assert sm.get(session_id) is None