"""阿里云 Qwen-Audio Realtime WebSocket 客户端"""
import asyncio
import base64
import json
import logging
from typing import Callable, Awaitable, Optional

import websockets
from websockets.client import WebSocketClientProtocol
from websockets.exceptions import ConnectionClosed

logger = logging.getLogger(__name__)

# server_vad 默认参数(与 backend/config.py 的 Settings 默认保持一致;可被构造参数覆盖)
# 2026-10-23 弱麦调优:断句等待放宽到 1200ms,减少半句截断。
DEFAULT_VAD_SILENCE_MS = 1200
DEFAULT_VAD_THRESHOLD = 0.5


class AliyunClientError(Exception):
    """AliyunClient 错误"""
    pass


class AliyunClient:
    """Qwen-Audio Realtime 客户端, 封装单个 WebSocket 会话。

    参考: C:\\Users\\luoji\\PycharmProjects\\TriTalkWithRealTime\\backend\\aliyun.py
    改造: 改为单实例多复用(每个 NpcSession 一个), 增加 inject_context。
    """

    def __init__(
        self,
        api_key: str,
        ws_url: str,
        voice: Optional[str],
        system_prompt: str,
        turn_detection: str = "server_vad",
        vad_silence_duration_ms: Optional[int] = None,
        vad_threshold: Optional[float] = None,
    ):
        self.api_key = api_key
        self.ws_url = ws_url
        self.voice = voice
        self.system_prompt = system_prompt
        self.turn_detection = turn_detection
        # VAD 调优参数(None → 用模块默认值),来源:Settings(可经环境变量覆写)
        self.vad_silence_duration_ms = (
            DEFAULT_VAD_SILENCE_MS if vad_silence_duration_ms is None else vad_silence_duration_ms
        )
        self.vad_threshold = DEFAULT_VAD_THRESHOLD if vad_threshold is None else vad_threshold
        self.ws: Optional[WebSocketClientProtocol] = None
        self._running = False
        self._dead = False
        self._recv_task: Optional[asyncio.Task] = None
        self._callbacks = {
            "on_audio_delta": None,
            "on_transcript": None,
            "on_transcript_partial": None,
            "on_response_started": None,
            "on_response_done": None,
            "on_disconnect": None,
        }

    @property
    def dead(self) -> bool:
        """上游连接是否已确认断开(快速失败,不再复用)。"""
        return self._dead

    async def _mark_dead(self) -> None:
        """标记连接失效并触发一次 on_disconnect 回调(幂等)。"""
        if self._dead:
            return
        self._dead = True
        cb = self._callbacks.get("on_disconnect")
        if cb:
            try:
                await cb()
            except Exception:
                logger.exception("on_disconnect callback error")

    async def connect(
        self,
        on_audio_delta: Optional[Callable[[str], Awaitable[None]]] = None,
        on_transcript: Optional[Callable[[str, str], Awaitable[None]]] = None,
        on_transcript_partial: Optional[Callable[[str, str], Awaitable[None]]] = None,
        on_response_done: Optional[Callable[[], Awaitable[None]]] = None,
        on_response_started: Optional[Callable[[str], Awaitable[None]]] = None,
        on_disconnect: Optional[Callable[[], Awaitable[None]]] = None,
    ) -> None:
        """建立 WebSocket 连接并配置会话。

        Args:
            on_audio_delta: 收到音频增量时回调, 参数为 base64 字符串
            on_transcript: 收到转写时回调, 参数为 (role, text)
            on_transcript_partial: 收到流式转写增量时回调, 参数为 (role, delta_text)
            on_response_done: 响应完成时回调
            on_response_started: 新响应开始时回调, 参数为 response_id
            on_disconnect: 上游连接断开时回调(快速失败通知)
        """
        self._dead = False
        self._callbacks["on_audio_delta"] = on_audio_delta
        self._callbacks["on_transcript"] = on_transcript
        self._callbacks["on_transcript_partial"] = on_transcript_partial
        self._callbacks["on_response_started"] = on_response_started
        self._callbacks["on_response_done"] = on_response_done
        self._callbacks["on_disconnect"] = on_disconnect

        headers = [
            ("Authorization", f"Bearer {self.api_key}"),
            ("user-agent", "mediator-training/1.0"),
        ]
        self.ws = await websockets.connect(self.ws_url, extra_headers=headers)
        self._running = True

        # 发送 session.update
        # 注意:Qwen-Audio Realtime 的系统人设字段是 `instructions`,不是 `system_prompt`
        # 字段名错误会被服务端静默忽略,导致 NPC 没有 persona。
        # 参考 docs/reference/aliyun-realtime/qwen-audio-docs.md
        td = self.turn_detection
        if td == "server_vad":
            td_obj = {
                "type": "server_vad",
                "threshold": self.vad_threshold,
                "silence_duration_ms": self.vad_silence_duration_ms,
            }
        elif td == "smart_turn":
            td_obj = {"type": "smart_turn"}
        elif td in ("manual", "null", None, ""):
            # 关闭 Aliyun 自动轮次检测。PTT 链路已移除,该模式下 NPC 不会自动响应,
            # 剧本应配 "server_vad"。
            td_obj = None
        else:
            td_obj = {"type": td}
        session_config = {
            "type": "session.update",
            "session": {
                "modalities": ["text", "audio"],
                "voice": self.voice,
                "instructions": self.system_prompt,
                "input_audio_format": "pcm",
                "output_audio_format": "pcm",
                "turn_detection": td_obj,
            },
        }
        logger.debug(f"session.update turn_detection={td_obj}")
        try:
            await self.ws.send(json.dumps(session_config))
        except Exception:
            # 发送 session.update 失败(上游握手后立即断开等):关闭半开的 WS,避免连接泄漏。
            self._running = False
            await self.ws.close()
            self.ws = None
            raise

        # 启动接收循环
        self._recv_task = asyncio.create_task(self._recv_loop())
        logger.info(f"AliyunClient connected to {self.ws_url[:50]}...")

    async def send_audio(self, pcm_bytes: bytes) -> None:
        """转发 PCM 音频到 Qwen。

        Args:
            pcm_bytes: 16kHz, 16bit, 单声道 PCM
        """
        if self._dead:
            raise AliyunClientError("upstream WebSocket is dead")
        if not self.ws:
            raise AliyunClientError("WebSocket not connected")
        event = {
            "type": "input_audio_buffer.append",
            "audio": base64.b64encode(pcm_bytes).decode("ascii"),
        }
        await self.ws.send(json.dumps(event))

    async def inject_context(self, text: str) -> None:
        """注入共享对话摘要到上下文, 触发新响应。

        用于切换 NPC 时把对方发言同步过来。
        """
        if self._dead:
            raise AliyunClientError("upstream WebSocket is dead")
        if not self.ws:
            raise AliyunClientError("WebSocket not connected")
        # 1. 注入为 user 消息(模型会把这条当作"我听到的"理解)
        await self.ws.send(json.dumps({
            "type": "conversation.item.create",
            "item": {
                "type": "message",
                "role": "user",
                "content": [{"type": "input_text", "text": text}],
            },
        }))
        # 2. 触发响应
        await self.ws.send(json.dumps({"type": "response.create"}))

    async def push_text(self, text: str) -> None:
        """只往上下文里塞一条文字(role=user), 不触发响应。

        自动路由模式:调解员和另一方的话都由这里扇出给每个 NPC,
        大家始终知道全场的对话;轮到自己时再 trigger_response()。
        """
        if self._dead:
            raise AliyunClientError("upstream WebSocket is dead")
        if not self.ws:
            raise AliyunClientError("WebSocket not connected")
        await self.ws.send(json.dumps({
            "type": "conversation.item.create",
            "item": {
                "type": "message",
                "role": "user",
                "content": [{"type": "input_text", "text": text}],
            },
        }))

    async def trigger_response(self, instructions: Optional[str] = None) -> None:
        """让模型对着当前上下文说一句(手动模式下的唯一触发口)。

        instructions 不为空时随 response.create 下发「只对这一轮生效」的附加指令，
        不改 session 级 instructions（不污染后续轮次，也不需要额外的 session.update）。
        实测：把「开口不能带称呼」放在这里，比写在 system prompt 里稳定得多。
        """
        if self._dead:
            raise AliyunClientError("upstream WebSocket is dead")
        if not self.ws:
            raise AliyunClientError("WebSocket not connected")
        msg: dict = {"type": "response.create"}
        if instructions:
            logger.debug(f"trigger_response instructions={instructions[:60]!r}")
            msg["response"] = {"modalities": ["text", "audio"], "instructions": instructions}
        await self.ws.send(json.dumps(msg))

    async def ping(self) -> None:
        """空轮次保活。

        实测(2026-12-26):上游 180s 没有任何响应就会 `response_idle_timeout` 强断。
        重发一次同 instructions 的 `session.update` 即可续命 —— 不产生对话项、
        不污染上下文(实测 inject 前后同一问题的回答一致)。
        """
        if self._dead or not self.ws:
            return
        await self.ws.send(json.dumps({
            "type": "session.update",
            "session": {"instructions": self.system_prompt},
        }))

    async def close(self) -> None:
        """关闭 WebSocket"""
        self._running = False
        self._dead = True
        if self._recv_task:
            self._recv_task.cancel()
            try:
                await self._recv_task
            except asyncio.CancelledError:
                pass
        if self.ws:
            await self.ws.close()
            self.ws = None

    async def _recv_loop(self) -> None:
        """后台接收循环"""
        try:
            while self._running and self.ws:
                try:
                    raw = await self.ws.recv()
                    if isinstance(raw, bytes):
                        # 音频帧(部分实现用二进制)
                        if self._callbacks["on_audio_delta"]:
                            await self._callbacks["on_audio_delta"](base64.b64encode(raw).decode("ascii"))
                        continue
                    event = json.loads(raw)
                    await self._handle_event(event)
                except ConnectionClosed:
                    logger.warning("AliyunClient WebSocket closed unexpectedly")
                    await self._mark_dead()
                    break
        except asyncio.CancelledError:
            pass
        except Exception as e:
            logger.exception(f"AliyunClient recv error: {e}")
            await self._mark_dead()

    async def _handle_event(self, event: dict) -> None:
        """处理单个事件"""
        event_type = event.get("type", "")
        # DEBUG: 列出所有事件类型,用于排查 transcript delta 名字(Qwen-Audio 在 text+audio 模态下
        # 文本增量的事件名可能与 OpenAI 兼容层不同,需要根据实际日志确认)。
        logger.debug(f"Aliyun event: type={event_type} keys={list(event.keys())}")

        if event_type == "response.audio.delta":
            audio_b64 = event.get("audio", event.get("delta", ""))
            if audio_b64 and self._callbacks["on_audio_delta"]:
                await self._callbacks["on_audio_delta"](audio_b64)

        elif event_type in ("response.audio_transcript.done", "conversation.item.input_audio_transcription.completed"):
            text = event.get("transcript", event.get("text", ""))
            role = "assistant" if "response" in event_type else "user"
            if text:
                logger.debug(f"Aliyun transcript ({role}): {text[:80]}")
            if text and self._callbacks["on_transcript"]:
                await self._callbacks["on_transcript"](role, text)

        elif event_type in ("response.audio_transcript.delta", "conversation.item.input_audio_transcription.delta"):
            # 流式增量:每个 chunk 是当前句子的一部分文字。
            # 转发给前端做"边说边出字"。如果服务端不发这种事件,handler 永不触发也无害。
            delta = event.get("delta", "")
            role = "assistant" if "response" in event_type else "user"
            if delta and self._callbacks["on_transcript_partial"]:
                await self._callbacks["on_transcript_partial"](role, delta)

        elif event_type == "response.created":
            response_id = event.get("response", {}).get("id", "")
            if response_id and self._callbacks["on_response_started"]:
                await self._callbacks["on_response_started"](response_id)

        elif event_type == "response.done":
            status = event.get("response", {}).get("status", "?")
            logger.debug(f"Aliyun response.done status={status}")
            if self._callbacks["on_response_done"]:
                await self._callbacks["on_response_done"]()