"""会话生命周期管理"""
import logging
import uuid
import time
from dataclasses import dataclass
from typing import Optional

from backend.case_loader import CaseConfig
from backend.npc_session import NpcSession

logger = logging.getLogger(__name__)

# 会话 idle 超时阈值(秒)。阿里云约 180s 空闲即断开上游;取 10 分钟足够覆盖正常训练的中场停顿,
# 又能及时回收「创建后从未连 WS / 客户端无 FIN 掉线」的孤儿会话。
SESSION_IDLE_TTL_SECONDS = 600


@dataclass
class Session:
    """单个训练会话"""
    session_id: str
    case_config: CaseConfig
    npc_sessions: dict[str, NpcSession]
    owner_uid: str
    # 最近一次收到 WS 活动的时间(音频/切换/结束等)。回收器据此判定 idle。
    last_activity: float = 0.0
    # 是否曾建立过 WS 连接:回收时用它决定要不要补写 DB 结束标记(与否都避免孤儿漏历史)。
    ever_connected: bool = False
    # 该会话是否启用自动路由:创建时定下,断线/热改配置也不会变。
    auto_route: bool = False


class SessionManager:
    """管理所有训练会话(单进程内存注册表)"""

    def __init__(self):
        self._sessions: dict[str, Session] = {}

    async def create(
        self,
        case_config: CaseConfig,
        api_key: str,
        ws_url: str,
        owner_uid: str,
        vad_silence_duration_ms: Optional[int] = None,
        vad_threshold: Optional[float] = None,
        auto_route: bool = False,
        ping_seconds: float = 0.0,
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
                    vad_silence_duration_ms=vad_silence_duration_ms,
                    vad_threshold=vad_threshold,
                    auto_route=auto_route,
                    ping_seconds=ping_seconds,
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

        now = time.time()
        self._sessions[session_id] = Session(
            session_id=session_id,
            case_config=case_config,
            npc_sessions=npc_sessions,
            owner_uid=owner_uid,
            last_activity=now,
            auto_route=auto_route,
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
        for npc in session.npc_sessions.values():
            await npc.close()
        logger.info(f"Session {session_id} ended")

    def list_active(self) -> list[str]:
        """列出所有活跃 session_id(供调试/管理用)"""
        return list(self._sessions.keys())

    async def reap_idle(self, max_idle_seconds: float) -> list[Session]:
        """结束 idle 超时的会话,返回被回收的 Session 列表(已从注册表移除)。

        调用方(回收器)负责对 `ever_connected` 的会话补写 DB 结束标记。
        """
        now = time.time()
        reaped: list[Session] = []
        for sid in list(self._sessions.keys()):
            session = self._sessions[sid]
            if now - session.last_activity > max_idle_seconds:
                reaped.append(session)
                await self.end(sid)
        return reaped

    # 内部占位回调
    async def _noop_audio(self, audio_b64: str) -> None:
        pass

    async def _noop_transcript(self, role: str, text: str) -> None:
        pass

    async def _noop_done(self) -> None:
        pass


# 全局单例
session_manager = SessionManager()