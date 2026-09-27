"""测试 AudioRouter"""
import asyncio
import pytest
from unittest.mock import AsyncMock, MagicMock
from backend.audio_router import AudioRouter
from backend.npc_session import NpcSession


@pytest.fixture
def two_sessions():
    """两个 mock NpcSession"""
    consumer = MagicMock(spec=NpcSession)
    consumer.npc_id = "consumer"
    consumer.is_active = False
    consumer.feed_audio = AsyncMock()
    consumer.inject_shared_context = AsyncMock()
    consumer.client = MagicMock()
    consumer.client.cancel_response = AsyncMock()
    consumer.wait_response_done = AsyncMock()  # 可能的方法

    operator = MagicMock(spec=NpcSession)
    operator.npc_id = "operator"
    operator.is_active = False
    operator.feed_audio = AsyncMock()
    operator.inject_shared_context = AsyncMock()
    operator.client = MagicMock()
    operator.client.cancel_response = AsyncMock()
    operator.wait_response_done = AsyncMock()

    return {"consumer": consumer, "operator": operator}


@pytest.mark.asyncio
async def test_initial_active_is_none(two_sessions):
    """初始时无激活 NPC"""
    router = AudioRouter(two_sessions)
    assert router.active_npc is None


@pytest.mark.asyncio
async def test_set_active_switches(two_sessions):
    """set_active 应切换 is_active 标志"""
    router = AudioRouter(two_sessions)
    await router.set_active("consumer")

    assert two_sessions["consumer"].is_active is True
    assert two_sessions["operator"].is_active is False
    assert router.active_npc == "consumer"


@pytest.mark.asyncio
async def test_set_active_to_new_npc(two_sessions):
    """从 consumer 切换到 operator"""
    router = AudioRouter(two_sessions)
    await router.set_active("consumer")
    await router.set_active("operator")

    assert two_sessions["consumer"].is_active is False
    assert two_sessions["operator"].is_active is True
    assert router.active_npc == "operator"


@pytest.mark.asyncio
async def test_set_active_injects_context(two_sessions):
    """切换时应向新 NPC 注入共享上下文"""
    router = AudioRouter(two_sessions)
    summary = "消费者说: 我要全额退款"

    await router.set_active("operator", context_summary=summary)

    two_sessions["operator"].inject_shared_context.assert_awaited_once_with(summary)
    two_sessions["consumer"].inject_shared_context.assert_not_called()


@pytest.mark.asyncio
async def test_set_active_invalid_npc_raises(two_sessions):
    """设置不存在的 NPC 应抛错"""
    router = AudioRouter(two_sessions)
    with pytest.raises(ValueError, match="not found"):
        await router.set_active("nonexistent")


@pytest.mark.asyncio
async def test_feed_audio_routes_to_active(two_sessions):
    """feed_mediator_audio 只发给激活的 NPC"""
    router = AudioRouter(two_sessions)
    await router.set_active("operator")

    audio = b"\x00\x01" * 50
    await router.feed_mediator_audio(audio)

    two_sessions["operator"].feed_audio.assert_awaited_once_with(audio)
    two_sessions["consumer"].feed_audio.assert_not_called()


@pytest.mark.asyncio
async def test_feed_audio_ignored_when_no_active(two_sessions):
    """无激活 NPC 时 feed_audio 应被忽略"""
    router = AudioRouter(two_sessions)
    await router.feed_mediator_audio(b"\x00" * 100)
    for s in two_sessions.values():
        s.feed_audio.assert_not_called()


@pytest.mark.asyncio
async def test_set_active_does_not_cancel_previous_npc(two_sessions):
    """切换 NPC 时不打断旧 NPC —— 打断的根源就是这里调 cancel_response()。"""
    router = AudioRouter(two_sessions)
    await router.set_active("consumer")

    await router.set_active("operator")

    consumer = two_sessions["consumer"]
    assert consumer.client.cancel_response.await_count == 0
    assert consumer.is_active is False
    assert two_sessions["operator"].is_active is True


@pytest.mark.asyncio
async def test_interrupt_active_is_gone():
    """PTT 移除后 interrupt_active 失去调用方，应一并删除。"""
    assert not hasattr(AudioRouter, "interrupt_active")
