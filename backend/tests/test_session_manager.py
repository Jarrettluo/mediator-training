"""测试 SessionManager"""
import asyncio
import pytest
import uuid
from unittest.mock import AsyncMock, MagicMock, patch
from backend.session_manager import SessionManager, Session
from backend.case_loader import CaseConfig, NpcConfig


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
        },
    )


@pytest.mark.asyncio
async def test_create_session_returns_session_id(sample_case_config, mock_settings):
    """create 应返回 session_id"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        MockNpc.return_value.start = AsyncMock()
        sm = SessionManager()
        session_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test", owner_uid="admin")
        assert isinstance(session_id, str)
        assert len(session_id) > 0


@pytest.mark.asyncio
async def test_create_session_creates_two_npc_sessions(sample_case_config, mock_settings):
    """create 应创建 2 个 NpcSession(consumer/operator)"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        MockNpc.return_value.start = AsyncMock()
        sm = SessionManager()
        session_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test", owner_uid="admin")
        # 应被调用 2 次
        assert MockNpc.call_count == 2


@pytest.mark.asyncio
async def test_get_returns_session(sample_case_config, mock_settings):
    """get 应返回 Session 对象"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        MockNpc.return_value.start = AsyncMock()
        sm = SessionManager()
        session_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test", owner_uid="admin")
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
        session_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test", owner_uid="admin")
        await sm.end(session_id)

        # 2 个 NPC 都应被 close
        assert npc_instance.close.await_count == 2
        assert sm.get(session_id) is None


@pytest.mark.asyncio
async def test_create_rolls_back_partial_connections_on_failure(sample_case_config, mock_settings):
    """第 2 个 NPC 启动失败时,应关闭已启动的第 1 个且不登记半成品会话。"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        good = MagicMock()
        good.start = AsyncMock()
        good.close = AsyncMock()
        bad = MagicMock()
        bad.start = AsyncMock(side_effect=RuntimeError("boom"))
        bad.close = AsyncMock()
        MockNpc.side_effect = [good, bad]

        sm = SessionManager()
        with pytest.raises(RuntimeError):
            await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test", owner_uid="admin")

        good.close.assert_awaited_once()  # 已启动的第 1 个 NPC 被回滚关闭
        assert sm.list_active() == []     # 不登记半成品会话


@pytest.mark.asyncio
async def test_reap_idle_ends_only_stale_sessions(sample_case_config, mock_settings):
    """reap_idle 只回收 idle 超时的会话,活跃的保留且被回收者关掉 NPC。"""
    with patch("backend.session_manager.NpcSession") as MockNpc:
        MockNpc.return_value.start = AsyncMock()
        MockNpc.return_value.close = AsyncMock()
        sm = SessionManager()
        stale_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test", owner_uid="admin")
        fresh_id = await sm.create(sample_case_config, api_key="sk-test", ws_url="wss://test", owner_uid="admin")

        sm.get(stale_id).last_activity = 0.0  # 很久以前 → 必被判 idle
        # fresh 保持 create 时写入的当前时间戳

        reaped = await sm.reap_idle(600)

        assert [s.session_id for s in reaped] == [stale_id]
        assert sm.get(stale_id) is None
        assert sm.get(fresh_id) is not None
        # 被回收的 stale 会话的 2 个 NPC 都被 close
        assert MockNpc.return_value.close.await_count == 2