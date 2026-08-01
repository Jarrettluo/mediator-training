"""训练记录的持久化与查询"""
import json
from typing import Optional

from backend.db import get_connection, get_session, get_session_transcript


def freeze_history(session_id: str, log, final_round: Optional[int] = None) -> None:
    """训练结束时调用, 生成历史快照。

    注意: transcript 已经在 append 时实时写入,
    这里只需确保 session 表标记 ended(由 log.freeze 完成)。
    本函数目前是占位(为后续添加历史快照预留)。
    """
    # 已经在 transcript_log.freeze() 中处理 session 结束标记
    pass


def list_all(limit: int = 50) -> list[dict]:
    """列出所有历史(按开始时间倒序)"""
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT session_id, case_id, started_at, ended_at, current_round
            FROM sessions
            WHERE ended_at IS NOT NULL
            ORDER BY started_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get(session_id: str) -> Optional[dict]:
    """获取单条历史详情(含 transcript)"""
    session = get_session(session_id)
    if not session:
        return None
    transcript = get_session_transcript(session_id)
    return {
        **session,
        "transcript": transcript,
    }