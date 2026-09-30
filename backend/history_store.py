"""训练记录的持久化与查询"""
from typing import Optional

from backend.db import get_connection, get_session, get_session_transcript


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