"""共享对话日志 - 内存 + SQLite 双写"""
import asyncio
import time
from dataclasses import dataclass, field
from typing import Optional

from backend.db import append_transcript, end_session, get_session_transcript


@dataclass
class TranscriptEntry:
    round: int
    role: str  # "mediator" / "consumer" / "operator"
    text: str
    timestamp: float = field(default_factory=time.time)
    npc_id: Optional[str] = None  # 来源 NPC, 用于 get_summary_for_npc 排除


class TranscriptLog:
    """单个 session 的对话日志。

    内存中维护列表, 同时同步写入 SQLite。
    """

    def __init__(self, session_id: str):
        self.session_id = session_id
        self.entries: list[TranscriptEntry] = []

    def append(self, entry: TranscriptEntry) -> None:
        """追加一条(内存 + SQLite,同步)。仅测试/批处理用;生产走 append_async。"""
        self.entries.append(entry)
        append_transcript(
            session_id=self.session_id,
            round_num=entry.round,
            role=entry.role,
            text=entry.text,
            npc_id=entry.npc_id,
        )

    async def append_async(self, entry: TranscriptEntry) -> None:
        """异步追加:内存 append 留在事件循环,仅 SQLite 写入丢进线程池。

        避免 `entries` 列表被事件循环(读摘要)与 to_thread 工作线程(写)并发访问。
        """
        self.entries.append(entry)
        await asyncio.to_thread(
            append_transcript,
            self.session_id,
            entry.round,
            entry.role,
            entry.text,
            entry.npc_id,
        )

    @classmethod
    async def restore(cls, session_id: str) -> "TranscriptLog":
        """从 SQLite 回填历史转写(重连时恢复切换摘要上下文)。"""
        rows = await asyncio.to_thread(get_session_transcript, session_id)
        log = cls(session_id)
        for row in rows:
            log.entries.append(TranscriptEntry(
                round=row["round"],
                role=row["role"],
                text=row["text"],
                npc_id=row["npc_id"],
            ))
        return log

    def get_summary_for_npc(self, npc_id: str, max_entries: int = 20) -> str:
        """生成该 NPC 未听过的对话摘要。

        排除该 NPC 自己的发言, 按时间倒序取最近 max_entries 条,
        然后反转成时间正序, 拼接成摘要文本。

        Returns:
            "消费者说: ...\n经营者说: ...\n调解员说: ..." 形式的文本
        """
        other_entries = [e for e in self.entries if e.npc_id != npc_id]
        recent = other_entries[-max_entries:]

        lines = []
        for e in recent:
            label = {
                "mediator": "调解员",
                "consumer": "消费者",
                "operator": "经营者",
            }.get(e.role, e.role)
            lines.append(f"{label}说: {e.text}")
        return "\n".join(lines)

    def freeze(self, final_round: int) -> None:
        """训练结束时调用, 标记 session 结束。"""
        end_session(self.session_id, final_round)