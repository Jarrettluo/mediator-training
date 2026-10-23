"""测试 AliyunClient"""
import asyncio
import json
import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from websockets.exceptions import ConnectionClosed
from backend.aliyun_client import AliyunClient, AliyunClientError


@pytest.fixture
def mock_websocket():
    """Mock Qwen WebSocket"""
    ws = AsyncMock()
    ws.send = AsyncMock()
    ws.recv = AsyncMock()
    ws.close = AsyncMock()
    return ws


@pytest.mark.asyncio
async def test_connect_sends_session_update(mock_websocket, mock_settings):
    """连接时应发送 session.update 配置"""
    client = AliyunClient(
        api_key="sk-test",
        ws_url="wss://test.example.com/realtime?model=test",
        voice="voice-1",
        system_prompt="你是测试NPC",
        turn_detection="server_vad",
    )

    with patch("backend.aliyun_client.websockets.connect", new=AsyncMock(return_value=mock_websocket)):
        await client.connect(on_audio_delta=AsyncMock(), on_transcript=AsyncMock(), on_response_done=AsyncMock())

    # 验证 session.update 已发送
    assert mock_websocket.send.call_count >= 1
    sent = json.loads(mock_websocket.send.call_args_list[0].args[0])
    assert sent["type"] == "session.update"
    assert sent["session"]["voice"] == "voice-1"
    assert "你是测试NPC" in sent["session"]["instructions"]
    assert sent["session"]["turn_detection"]["type"] == "server_vad"


@pytest.mark.asyncio
async def test_send_audio_calls_append(mock_websocket, mock_settings):
    """send_audio 应发送 input_audio_buffer.append"""
    client = AliyunClient(
        api_key="sk-test",
        ws_url="wss://test.example.com/realtime?model=test",
        voice="voice-1",
        system_prompt="test",
    )
    with patch("backend.aliyun_client.websockets.connect", new=AsyncMock(return_value=mock_websocket)):
        await client.connect(on_audio_delta=AsyncMock(), on_transcript=AsyncMock(), on_response_done=AsyncMock())
    mock_websocket.send.reset_mock()

    audio_bytes = b"\x00\x01" * 100
    await client.send_audio(audio_bytes)

    sent = json.loads(mock_websocket.send.call_args.args[0])
    assert sent["type"] == "input_audio_buffer.append"
    assert "audio" in sent  # base64 编码


@pytest.mark.asyncio
async def test_inject_context_sends_conversation_item(mock_websocket, mock_settings):
    """inject_context 应发送 conversation.item.create + response.create"""
    client = AliyunClient(
        api_key="sk-test",
        ws_url="wss://test.example.com/realtime?model=test",
        voice="voice-1",
        system_prompt="test",
    )
    with patch("backend.aliyun_client.websockets.connect", new=AsyncMock(return_value=mock_websocket)):
        await client.connect(on_audio_delta=AsyncMock(), on_transcript=AsyncMock(), on_response_done=AsyncMock())
    mock_websocket.send.reset_mock()

    await client.inject_context("消费者说: 我要退费")

    sent_messages = [json.loads(c.args[0])["type"] for c in mock_websocket.send.call_args_list]
    assert "conversation.item.create" in sent_messages
    assert "response.create" in sent_messages


@pytest.mark.asyncio
async def test_close_calls_websocket_close(mock_websocket, mock_settings):
    """close 应关闭 WebSocket"""
    client = AliyunClient(
        api_key="sk-test",
        ws_url="wss://test.example.com/realtime?model=test",
        voice="voice-1",
        system_prompt="test",
    )
    with patch("backend.aliyun_client.websockets.connect", new=AsyncMock(return_value=mock_websocket)):
        await client.connect(on_audio_delta=AsyncMock(), on_transcript=AsyncMock(), on_response_done=AsyncMock())
    await client.close()
    mock_websocket.close.assert_awaited_once()


@pytest.mark.asyncio
async def test_response_done_callback_fires(mock_websocket, mock_settings):
    """收到 response.done 事件时应触发 on_response_done 回调"""
    on_response_done = AsyncMock()

    client = AliyunClient(
        api_key="sk-test",
        ws_url="wss://test.example.com/realtime?model=test",
        voice="voice-1",
        system_prompt="test",
    )
    client._callbacks["on_response_done"] = on_response_done

    await client._handle_event({"type": "response.done", "response": {"status": "completed"}})

    on_response_done.assert_awaited_once()


@pytest.mark.asyncio
async def test_response_created_callback_fires_with_response_id():
    """新响应创建时应通知上层解除该 NPC 的字幕抑制。"""
    client = AliyunClient(
        api_key="sk-test",
        ws_url="wss://test.example.com/realtime?model=test",
        voice="voice-1",
        system_prompt="test",
    )
    on_response_started = AsyncMock()
    client._callbacks["on_response_started"] = on_response_started

    await client._handle_event({
        "type": "response.created",
        "response": {"id": "resp_new"},
    })

    on_response_started.assert_awaited_once_with("resp_new")


# ---------- 断线快速失败 ----------

@pytest.mark.asyncio
async def test_mark_dead_fires_on_disconnect_once(mock_settings):
    """断线置 dead 时 on_disconnect 回调只触发一次。"""
    client = AliyunClient(api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x")
    on_disconnect = AsyncMock()
    client._callbacks["on_disconnect"] = on_disconnect

    await client._mark_dead()
    await client._mark_dead()  # 第二次应 no-op

    assert client.dead is True
    on_disconnect.assert_awaited_once()


@pytest.mark.asyncio
async def test_recv_loop_marks_dead_on_connection_closed(mock_websocket, mock_settings):
    """上游 WebSocket 断开时 recv 循环应置 dead 并触发 on_disconnect。"""
    client = AliyunClient(api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x")
    on_disconnect = AsyncMock()
    client.ws = mock_websocket
    client._running = True
    client._callbacks["on_disconnect"] = on_disconnect
    mock_websocket.recv.side_effect = ConnectionClosed(None, None)

    await client._recv_loop()

    assert client.dead is True
    on_disconnect.assert_awaited_once()


@pytest.mark.asyncio
async def test_send_audio_raises_when_dead(mock_websocket, mock_settings):
    """dead 后 send_audio 应短路抛错,不再尝试写已断的连接。"""
    client = AliyunClient(api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x")
    client.ws = mock_websocket  # ws 尚在,但已被标记 dead
    client._dead = True

    with pytest.raises(AliyunClientError):
        await client.send_audio(b"\x00\x01")


@pytest.mark.asyncio
async def test_inject_context_raises_when_dead(mock_websocket, mock_settings):
    """dead 后 inject_context 应短路抛错,不再尝试写已断的连接。"""
    client = AliyunClient(api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x")
    client.ws = mock_websocket  # ws 尚在,但已被标记 dead
    client._dead = True

    with pytest.raises(AliyunClientError):
        await client.inject_context("消费者说: 我要退")


# ---------- VAD 参数可配置（2026-10-23 弱麦调优） ----------

@pytest.mark.asyncio
async def test_session_update_uses_default_vad_params(mock_websocket, mock_settings):
    """默认断句参数应为 1200ms / 0.5（弱麦调优后）。"""
    client = AliyunClient(
        api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x",
    )
    with patch("backend.aliyun_client.websockets.connect", new=AsyncMock(return_value=mock_websocket)):
        await client.connect(on_audio_delta=AsyncMock(), on_transcript=AsyncMock(), on_response_done=AsyncMock())
    sent = json.loads(mock_websocket.send.call_args_list[0].args[0])
    td = sent["session"]["turn_detection"]
    assert td["type"] == "server_vad"
    assert td["silence_duration_ms"] == 1200
    assert td["threshold"] == 0.5


@pytest.mark.asyncio
async def test_session_update_uses_custom_vad_params(mock_websocket, mock_settings):
    """构造参数可覆盖 VAD 断句参数（来源 Settings / 环境变量）。"""
    client = AliyunClient(
        api_key="sk-test", ws_url="wss://test", voice="v", system_prompt="x",
        vad_silence_duration_ms=1500, vad_threshold=0.4,
    )
    with patch("backend.aliyun_client.websockets.connect", new=AsyncMock(return_value=mock_websocket)):
        await client.connect(on_audio_delta=AsyncMock(), on_transcript=AsyncMock(), on_response_done=AsyncMock())
    sent = json.loads(mock_websocket.send.call_args_list[0].args[0])
    td = sent["session"]["turn_detection"]
    assert td["silence_duration_ms"] == 1500
    assert td["threshold"] == 0.4
