"""测试 NpcSession"""
import asyncio
import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from backend.npc_session import NpcSession
from backend.case_loader import NpcConfig


@pytest.fixture
def sample_npc_config():
    return NpcConfig(
        npc_id="consumer",
        name="王女士",
        display_name="消费者",
        role_label="王女士",
        voice="voice-1",
        avatar="assets/consumer_wang.png",
        system_prompt="你是王女士",
    )


@pytest.fixture
def mock_aliyun_client():
    client = AsyncMock()
    client.connect = AsyncMock()
    client.send_audio = AsyncMock()
    client.inject_context = AsyncMock()
    client.close = AsyncMock()
    return client


@pytest.mark.asyncio
async def test_start_calls_connect(sample_npc_config, mock_aliyun_client, mock_settings):
    """start 应建立 AliyunClient 连接并注册回调"""
    with patch("backend.npc_session.AliyunClient", return_value=mock_aliyun_client):
        session = NpcSession(
            npc_id="consumer",
            persona=sample_npc_config,
            session_id="sess_001",
            api_key="sk-test",
            ws_url="wss://test.example.com/realtime?model=test",
        )
        on_audio = AsyncMock()
        on_transcript = AsyncMock()
        on_done = AsyncMock()
        await session.start(on_audio, on_transcript, on_done)

    mock_aliyun_client.connect.assert_awaited_once()
    call_kwargs = mock_aliyun_client.connect.call_args.kwargs
    assert call_kwargs["on_audio_delta"] == on_audio
    assert call_kwargs["on_transcript"] == on_transcript
    assert call_kwargs["on_response_done"] == on_done
    assert session.is_active is False  # 初始未激活


@pytest.mark.asyncio
async def test_feed_audio_routes_to_client(sample_npc_config, mock_aliyun_client, mock_settings):
    """feed_audio 应转发到 AliyunClient"""
    with patch("backend.npc_session.AliyunClient", return_value=mock_aliyun_client):
        session = NpcSession(
            npc_id="consumer",
            persona=sample_npc_config,
            session_id="sess_001",
            api_key="sk-test",
            ws_url="wss://test.example.com/realtime?model=test",
        )
        await session.start(AsyncMock(), AsyncMock(), AsyncMock())
        session.is_active = True
        await session.feed_audio(b"\x00\x01" * 100)

    mock_aliyun_client.send_audio.assert_awaited_once_with(b"\x00\x01" * 100)


@pytest.mark.asyncio
async def test_feed_audio_blocked_when_inactive(sample_npc_config, mock_aliyun_client, mock_settings):
    """is_active=False 时 feed_audio 应被忽略"""
    with patch("backend.npc_session.AliyunClient", return_value=mock_aliyun_client):
        session = NpcSession(
            npc_id="consumer",
            persona=sample_npc_config,
            session_id="sess_001",
            api_key="sk-test",
            ws_url="wss://test.example.com/realtime?model=test",
        )
        await session.start(AsyncMock(), AsyncMock(), AsyncMock())
        # is_active 默认为 False
        await session.feed_audio(b"\x00\x01" * 100)

    mock_aliyun_client.send_audio.assert_not_called()


@pytest.mark.asyncio
async def test_inject_shared_context(sample_npc_config, mock_aliyun_client, mock_settings):
    """inject_shared_context 应调用 client.inject_context"""
    with patch("backend.npc_session.AliyunClient", return_value=mock_aliyun_client):
        session = NpcSession(
            npc_id="consumer",
            persona=sample_npc_config,
            session_id="sess_001",
            api_key="sk-test",
            ws_url="wss://test.example.com/realtime?model=test",
        )
        await session.start(AsyncMock(), AsyncMock(), AsyncMock())
        await session.inject_shared_context("对方说: 同意调解")

    mock_aliyun_client.inject_context.assert_awaited_once_with("对方说: 同意调解")


@pytest.mark.asyncio
async def test_close_calls_client_close(sample_npc_config, mock_aliyun_client, mock_settings):
    """close 应关闭 AliyunClient"""
    with patch("backend.npc_session.AliyunClient", return_value=mock_aliyun_client):
        session = NpcSession(
            npc_id="consumer",
            persona=sample_npc_config,
            session_id="sess_001",
            api_key="sk-test",
            ws_url="wss://test.example.com/realtime?model=test",
        )
        await session.start(AsyncMock(), AsyncMock(), AsyncMock())
        await session.close()

    mock_aliyun_client.close.assert_awaited_once()