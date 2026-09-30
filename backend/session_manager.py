"""会话生命周期管理"""
import asyncio
import logging
import uuid
import time
from dataclasses import dataclass, field
from typing import Optional

from backend.case_loader import CaseConfig
from backend.npc_session import NpcSession

logger = logging.getLogger(__name__)


@dataclass
class Session:
    """单个训练会话"""
    session_id: str
    case_config: CaseConfig
    npc_sessions: dict[str, NpcSession]
    started_at: float
    api_key: str
    ws_url: str
    ended_at: Optional[float] = None
    final_round: int = 1


class SessionManager:
    """管理所有训练会话(单进程内存注册表)"""

    def __init__(self):
        self._sessions: dict[str, Session] = {}

    async def create(
        self,
        case_config: CaseConfig,
        api_key: str,
        ws_url: str,
    ) -> str:
        """创建训练会话, 为每个 NPC 启动一个 NpcSession。

        Returns:
            session_id
        """
        session_id = f"sess_{uuid.uuid4().hex[:12]}"
        npc_sessions: dict[str, NpcSession] = {}

        try:
            for npc_id, persona in case_config.npcs.items():
                npc = NpcSession(
                    npc_id=npc_id,
                    persona=persona,
                    session_id=session_id,
                    api_key=api_key,
                    ws_url=ws_url,
                )
                # 注意:start 回调由 main.py 在收到 WebSocket 消息时设置
                # 这里先用占位回调, 真正的回调在 ws handler 中替换
                await npc.start(
                    on_audio_delta=self._noop_audio,
                    on_transcript=self._noop_transcript,
                    on_response_done=self._noop_done,
                )
                npc_sessions[npc_id] = npc
        except Exception:
            # 逐个启动途中失败:关闭已启动的 NPC,避免上游 WS 连接泄漏
            logger.exception(f"Session {session_id} create failed, rolling back started NPCs")
            for started in npc_sessions.values():
                try:
                    await started.close()
                except Exception:
                    pass
            raise

        self._sessions[session_id] = Session(
            session_id=session_id,
            case_config=case_config,
            npc_sessions=npc_sessions,
            started_at=time.time(),
            api_key=api_key,
            ws_url=ws_url,
        )
        logger.info(f"Session {session_id} created for case {case_config.case_id}")
        return session_id

    def get(self, session_id: str) -> Optional[Session]:
        """获取会话"""
        return self._sessions.get(session_id)

    async def end(self, session_id: str) -> None:
        """结束会话, 关闭所有 NpcSession (幂等)"""
        session = self._sessions.pop(session_id, None)
        if not session:
            return
        session.ended_at = time.time()
        for npc in session.npc_sessions.values():
            await npc.close()
        logger.info(f"Session {session_id} ended")

    def list_active(self) -> list[str]:
        """列出所有活跃 session_id(供调试/管理用)"""
        return list(self._sessions.keys())

    # 内部占位回调
    async def _noop_audio(self, audio_b64: str) -> None:
        pass

    async def _noop_transcript(self, role: str, text: str) -> None:
        pass

    async def _noop_done(self) -> None:
        pass


# 全局单例
session_manager = SessionManager()