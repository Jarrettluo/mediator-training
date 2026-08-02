"""音频路由器 - 决定调解员音频流向哪个 NPC"""
import asyncio
import logging
from typing import Optional

from backend.npc_session import NpcSession

logger = logging.getLogger(__name__)


class AudioRouter:
    """管理激活的 NPC, 路由调解员音频。

    关键约束: 任何时候只有 1 个 NPC 接收调解员音频, 其他物理隔离。
    """

    def __init__(self, npc_sessions: dict[str, NpcSession]):
        self._sessions = npc_sessions
        self.active_npc: Optional[str] = None

    async def set_active(self, npc_id: str, context_summary: Optional[str] = None) -> None:
        """切换激活 NPC。

        Args:
            npc_id: 目标 NPC id
            context_summary: 可选, 切换时注入的共享对话摘要

        Raises:
            ValueError: npc_id 不存在
        """
        if npc_id not in self._sessions:
            raise ValueError(f"NPC {npc_id} not found in router")

        # 旧的设为非激活,并取消它的 in-flight 响应(避免语音继续 stream 造成叠加)
        if self.active_npc and self.active_npc != npc_id:
            old = self._sessions[self.active_npc]
            old.is_active = False
            logger.info(f"AudioRouter: deactivated {self.active_npc} (response cancelled)")
            await old.client.cancel_response()

        # 新的激活
        new = self._sessions[npc_id]
        new.is_active = True
        self.active_npc = npc_id
        logger.info(f"AudioRouter: activated {npc_id}")

        # 注入共享上下文(让 NPC 知道对方/调解员说了什么)
        if context_summary:
            logger.debug(
                f"AudioRouter: injecting {len(context_summary)} chars "
                f"of context to {npc_id}"
            )
            await new.inject_shared_context(context_summary)

    async def feed_mediator_audio(self, pcm_bytes: bytes) -> None:
        """转发调解员音频到激活 NPC。

        Args:
            pcm_bytes: PCM 音频字节
        """
        if not self.active_npc:
            return
        await self._sessions[self.active_npc].feed_audio(pcm_bytes)

    async def interrupt_active(self) -> Optional[str]:
        """打断当前激活 NPC 的生成(PTT 按下 / 主动切换时调用)。

        Returns:
            被打断的 npc_id,或 None
        """
        if not self.active_npc:
            return None
        old = self._sessions[self.active_npc]
        logger.info(f"AudioRouter: interrupt {self.active_npc}")
        await old.client.cancel_response()
        return self.active_npc
