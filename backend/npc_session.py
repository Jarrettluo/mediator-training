"""单个 NPC 的 Qwen 会话封装"""
import asyncio
import logging
from typing import Callable, Awaitable, Optional

from backend.aliyun_client import AliyunClient
from backend.case_loader import NpcConfig

logger = logging.getLogger(__name__)


class NpcSession:
    """单个 NPC 的完整 Qwen 会话状态。

    包含一个 AliyunClient 实例、is_active 状态、persona 配置。
    """

    def __init__(
        self,
        npc_id: str,
        persona: NpcConfig,
        session_id: str,
        api_key: str,
        ws_url: str,
        vad_silence_duration_ms: Optional[int] = None,
        vad_threshold: Optional[float] = None,
    ):
        self.npc_id = npc_id
        self.persona = persona
        self.session_id = session_id
        self.client = AliyunClient(
            api_key=api_key,
            ws_url=ws_url,
            voice=persona.voice,
            system_prompt=persona.system_prompt,
            turn_detection=persona.turn_detection,
            vad_silence_duration_ms=vad_silence_duration_ms,
            vad_threshold=vad_threshold,
        )
        self.is_active: bool = False
        self._started: bool = False

    async def start(
        self,
        on_audio_delta: Callable[[str], Awaitable[None]],
        on_transcript: Callable[[str, str], Awaitable[None]],
        on_response_done: Callable[[], Awaitable[None]],
    ) -> None:
        """建立 Qwen 会话并注册回调。"""
        await self.client.connect(
            on_audio_delta=on_audio_delta,
            on_transcript=on_transcript,
            on_response_done=on_response_done,
        )
        self._started = True
        logger.info(f"NpcSession {self.npc_id} started")

    async def feed_audio(self, pcm_bytes: bytes) -> None:
        """转发调解员音频。仅当 is_active=True 时真正发送。"""
        if not self.is_active:
            return  # 物理隔离:未激活的 NPC 收不到音频
        await self.client.send_audio(pcm_bytes)

    async def inject_shared_context(self, summary: str) -> None:
        """把共享对话摘要注入这个 NPC 的上下文。"""
        await self.client.inject_context(summary)
        logger.debug(f"NpcSession {self.npc_id} context injected ({len(summary)} chars)")

    async def close(self) -> None:
        """关闭 Qwen 会话。"""
        if self._started:
            await self.client.close()
            self._started = False
            logger.info(f"NpcSession {self.npc_id} closed")