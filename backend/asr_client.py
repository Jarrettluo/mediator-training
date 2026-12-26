"""阿里云 Fun-ASR-Realtime 客户端（调解员专用麦克风转写）

为什么单独接一条 ASR：
- Qwen-Audio Realtime 的 `voice` 只能在**第一次** session.update 设置，会话中途换音色
  会被拒（实测：`Cannot update 'voice' after session has started processing audio`）。
  所以「一个 NPC 一条 WS」不能省；调解员的话就没办法靠 NPC 会话顺带转写
  （切走之后的 NPC 收不到音频）。
- fun-asr-realtime 走 DashScope 的 run-task 协议，流式逐字出文本、带句尾
  `sentence_end` 标记，按音频秒计费（¥0.00033/s）。

关键坑（都已实测）：
- 建好任务后若 **23 秒**没有任何音频，服务端会 `task-failed`（request timeout）。
  所以空闲时要继续送等长静音 PCM，而不是停发。
- 服务端会**重写**当前句的文本（例如「喝同里」→「合同里」），partial 回调给的是
  当前整句文本而不是增量；由上层做整段替换。
- 连接是懒建立的：第一块音频到时才连（不浪费空闲时段的识别费），
  task-started 之前到达的音频先缓存，就绪后一次性灌进去，避免第一句话丢头。
"""
import asyncio
import json
import logging
import time
import uuid
from typing import Awaitable, Callable, Optional

import websockets
from websockets.exceptions import ConnectionClosed

logger = logging.getLogger(__name__)

# 句尾静音阈值（ms）：越小越跟手，太小会把一句话切成两半。
DEFAULT_MAX_SENTENCE_SILENCE = 500
# task-started 之前最多缓存多少字节音频（16k/16bit => 32KB/s，这里约 4 秒）
MAX_PENDING_BYTES = 16000 * 2 * 4


class AsrClient:
    """单个会话的调解员 ASR 连接。

    懒连接 + 断线重连（最多 3 次）；连接失败会回调 on_unavailable。
    """

    def __init__(
        self,
        api_key: str,
        ws_url: str,
        model: str = "fun-asr-realtime",
        sample_rate: int = 16000,
        max_sentence_silence: int = DEFAULT_MAX_SENTENCE_SILENCE,
        silence_keepalive_seconds: float = 0.8,
    ):
        self.api_key = api_key
        self.ws_url = ws_url
        self.model = model
        self.sample_rate = sample_rate
        self.max_sentence_silence = max_sentence_silence
        self.silence_keepalive_seconds = silence_keepalive_seconds

        self.ws = None
        self._ready = asyncio.Event()
        self._running = False
        self._dead = False
        self._closed = False
        self._recv_task: Optional[asyncio.Task] = None
        self._keepalive_task: Optional[asyncio.Task] = None
        self._connect_task: Optional[asyncio.Task] = None
        self._last_audio_at: float = 0.0
        self._pending = bytearray()

        self._on_partial: Optional[Callable[[str, Optional[int]], Awaitable[None]]] = None
        self._on_final: Optional[Callable[[str, Optional[int]], Awaitable[None]]] = None
        self._on_unavailable: Optional[Callable[[str], Awaitable[None]]] = None

        # 当前句状态：sentence_id 变化 → 新的一句
        self._sentence_id: Optional[int] = None
        # 最近一次拿到的当前句文本（sentence_end 时若 text 为空则兜底用它）
        self._pending_sentence_text: str = ""

    @property
    def dead(self) -> bool:
        return self._dead

    def configure(
        self,
        on_partial: Callable[[str, Optional[int]], Awaitable[None]],
        on_final: Callable[[str, Optional[int]], Awaitable[None]],
        on_unavailable: Optional[Callable[[str], Awaitable[None]]] = None,
    ) -> None:
        """挂回调。连接可以晚于回调建立（懒连接）。"""
        self._on_partial = on_partial
        self._on_final = on_final
        self._on_unavailable = on_unavailable

    async def send_audio(self, pcm_bytes: bytes) -> None:
        """送 16k/16bit/单声道 PCM。还没连上就缓存，连上后先灌缓存。"""
        if self._dead or self._closed:
            return
        self._last_audio_at = time.monotonic()
        if not self._ready.is_set():
            self._pending.extend(pcm_bytes)
            if len(self._pending) > MAX_PENDING_BYTES:
                del self._pending[: len(self._pending) - MAX_PENDING_BYTES]
            if self._connect_task is None or self._connect_task.done():
                self._connect_task = asyncio.create_task(self._connect_loop())
            return
        await self._send_raw(pcm_bytes)

    async def _send_raw(self, data: bytes) -> None:
        if not self.ws or not self._running:
            return
        try:
            await self.ws.send(data)
        except Exception:
            logger.debug("AsrClient send failed", exc_info=True)

    async def _connect_loop(self) -> None:
        """首次连接 + 失败重连（退避 0.4/0.9/1.5s）。"""
        if self._dead or self._closed:
            return
        for attempt in range(1, 4):
            try:
                await self._open()
                await asyncio.wait_for(self._ready.wait(), timeout=8)
                # 就绪：把缓存音频灌进去（第一句话不丢头）
                pending, self._pending = bytes(self._pending), bytearray()
                if pending:
                    await self._send_raw(pending)
                return
            except Exception as exc:
                logger.warning(f"AsrClient connect attempt {attempt} failed: {exc}")
                await self._close_ws()
                await asyncio.sleep(0.4 * attempt)
        self._dead = True
        if self._on_unavailable:
            try:
                await self._on_unavailable("asr_unavailable")
            except Exception:
                pass

    async def _open(self) -> None:
        headers = [("Authorization", f"Bearer {self.api_key}")]
        self.ws = await websockets.connect(self.ws_url, extra_headers=headers)
        self._task_id = uuid.uuid4().hex
        self._sentence_id = None
        self._ready.clear()
        self._running = True
        # run-task 必须先于任何音频
        await self.ws.send(json.dumps({
            "header": {"action": "run-task", "task_id": self._task_id, "streaming": "duplex"},
            "payload": {
                "task_group": "audio",
                "task": "asr",
                "function": "recognition",
                "model": self.model,
                "parameters": {
                    "sample_rate": self.sample_rate,
                    "format": "pcm",
                    "max_sentence_silence": self.max_sentence_silence,
                    "punctuation_prediction_enabled": True,
                },
                "input": {},
            },
        }))
        self._recv_task = asyncio.create_task(self._recv_loop())
        logger.info(f"AsrClient opened ({self.model}, silence={self.max_sentence_silence}ms)")
        if self.silence_keepalive_seconds > 0 and not self._keepalive_task:
            self._keepalive_task = asyncio.create_task(self._silence_loop())

    async def _close_ws(self) -> None:
        ws, self.ws = self.ws, None
        self._running = False
        self._ready.clear()
        if ws:
            try:
                await ws.close()
            except Exception:
                pass

    async def _silence_loop(self) -> None:
        """空闲时送等长静音保住 run-task。

        实测：建好任务后 23 秒没有任何音频，服务端直接 `task-failed`（request timeout）。
        半双工下 NPC 说话时前端会暂停麦克风，这个间断很容易超过 23 秒。
        """
        try:
            while self._running and not self._closed:
                await asyncio.sleep(self.silence_keepalive_seconds)
                if not self._ready.is_set():
                    continue
                idle = time.monotonic() - self._last_audio_at
                if idle < self.silence_keepalive_seconds:
                    continue
                await self._send_raw(b"\x00" * (self.sample_rate * 2))
                self._last_audio_at = time.monotonic()
        except asyncio.CancelledError:
            pass

    async def close(self) -> None:
        self._closed = True
        self._running = False
        self._dead = True
        for task in (self._keepalive_task, self._connect_task, self._recv_task):
            if task and not task.done():
                task.cancel()
        self._keepalive_task = self._connect_task = self._recv_task = None
        ws, self.ws = self.ws, None
        if ws:
            try:
                if self._ready.is_set():
                    await ws.send(json.dumps({
                        "header": {"action": "finish-task", "task_id": self._task_id,
                                   "streaming": "duplex"},
                        "payload": {"input": {}},
                    }))
                await ws.close()
            except Exception:
                pass

    async def _recv_loop(self) -> None:
        """接收循环。连接异常退出后自动重连（退避 0.5/1.0/1.5s，最多 3 次）。"""
        attempt = 0
        while self._running and not self._closed:
            try:
                async for raw in self.ws:
                    if isinstance(raw, bytes):
                        continue
                    self._handle(json.loads(raw))
                # 正常退出循环（服务端关连接）
                logger.warning("AsrClient stream ended")
            except asyncio.CancelledError:
                raise
            except ConnectionClosed:
                logger.warning("AsrClient connection closed")
            except Exception:
                logger.exception("AsrClient recv error")
            if self._closed or not self._running:
                break
            attempt += 1
            if attempt > 3:
                self._dead = True
                if self._on_unavailable:
                    try:
                        await self._on_unavailable("asr_unavailable")
                    except Exception:
                        pass
                return
            await self._close_ws()
            await asyncio.sleep(0.5 * attempt)
            try:
                await self._open()
                await asyncio.wait_for(self._ready.wait(), timeout=8)
                attempt = 0
            except Exception:
                logger.warning("AsrClient reconnect failed", exc_info=True)

    def _handle(self, event: dict) -> None:
        header = event.get("header") or {}
        ev = header.get("event")
        if ev == "task-started":
            self._ready.set()
            logger.info(f"AsrClient task-started id={header.get('task_id')}")
            return
        if ev == "result-generated":
            sentence = ((event.get("payload") or {}).get("output") or {}).get("sentence") or {}
            self._consume_sentence(sentence)
            return
        if ev in ("task-failed", "task-finished"):
            msg = header.get("error_message") or header.get("error_code") or ""
            logger.warning(f"AsrClient {ev}: {msg}")
            self._ready.clear()
            # 主动关掉 ws，让 recv 循环走重连
            asyncio.create_task(self._close_ws())

    def _consume_sentence(self, sentence: dict) -> None:
        sid = sentence.get("sentence_id")
        text = sentence.get("text") or ""
        ended = bool(sentence.get("sentence_end"))
        if sid != self._sentence_id:
            self._sentence_id = sid
        if ended:
            final_text = text.strip()
            if not final_text and self._pending_sentence_text:
                final_text = self._pending_sentence_text.strip()
            self._pending_sentence_text = ""
            if final_text and self._on_final:
                asyncio.create_task(self._safe_call(self._on_final, final_text, sid))
            return
        if text:
            self._pending_sentence_text = text
            if self._on_partial:
                asyncio.create_task(self._safe_call(self._on_partial, text, sid))

    @staticmethod
    async def _safe_call(cb, *args) -> None:
        try:
            await cb(*args)
        except Exception:
            logger.exception("AsrClient callback failed")
