"""训练记录的持久化与查询。

list_all / get 都 LEFT JOIN cases(带出 title/summary/difficulty)与 session_reviews
(带出 score/review_status);case 被删、或尚未评分时对应字段为 None,前端据此回退。
"""
from typing import Optional

from backend.db import (
    clear_history as db_clear_history,
    get_connection,
    get_review,
    get_session,
    get_session_transcript,
)


def list_all(
    limit: int = 50,
    sort: str = "time_desc",
    uid: Optional[str] = None,
) -> list[dict]:
    """列出所有历史(默认按开始时间倒序),带案例标题/简介/难度与评分结果。

    sort: time_desc | time_asc | score_desc(未评分 score IS NULL 排最末)。
    uid:  按训练人(users.uid 存入 sessions.username)过滤,None 表示全部。
    """
    # ORDER BY 子句是有限白名单拼装,不来自用户输入的原始字符串。
    order_by = {
        "time_desc": "s.started_at DESC",
        "time_asc": "s.started_at ASC",
        "score_desc": "(r.score IS NULL), r.score DESC, s.started_at DESC",
    }.get(sort, "s.started_at DESC")

    sql = f"""
        SELECT
          s.session_id, s.case_id, s.username AS trainer,
          s.started_at, s.ended_at, s.current_round,
          c.title AS case_title, c.summary AS case_summary,
          c.difficulty AS difficulty, c.difficulty_label AS difficulty_label,
          r.score AS score, r.status AS review_status
        FROM sessions s
        LEFT JOIN cases c ON c.case_id = s.case_id
        LEFT JOIN session_reviews r ON r.session_id = s.session_id
        WHERE s.ended_at IS NOT NULL"""

    params: list = []
    if uid:
        sql += "\n AND s.username = ?"
        params.append(uid)

    sql += f"\n ORDER BY {order_by}\n LIMIT ?"
    params.append(limit)

    conn = get_connection()
    try:
        rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get(session_id: str) -> Optional[dict]:
    """获取单条历史详情(含 transcript + 案例信息 + 评审结果)。"""
    session = get_session(session_id)
    if not session:
        return None

    conn = get_connection()
    try:
        case = conn.execute(
            "SELECT * FROM cases WHERE case_id = ?", (session["case_id"],)
        ).fetchone()
        # 角色元信息(名字/身份/头像):对话记录要按「和谁说的」来分人,不是只标 消费者/经营者
        npc_rows = conn.execute(
            "SELECT npc_id, name, display_name, role_label, avatar FROM case_npcs "
            "WHERE case_id = ? ORDER BY npc_id ASC",
            (session["case_id"],),
        ).fetchall()
    finally:
        conn.close()

    transcript = get_session_transcript(session_id)
    review = get_review(session_id)

    return {
        "session_id": session["session_id"],
        "case_id": session["case_id"],
        "trainer": session.get("username"),
        "started_at": session["started_at"],
        "ended_at": session["ended_at"],
        "current_round": session["current_round"],
        "status": session.get("status"),
        "case_title": case["title"] if case else session["case_id"],
        "case_summary": case["summary"] if case else None,
        "difficulty_label": case["difficulty_label"] if case else None,
        "review": review,  # None 或 {status, score, dimensions, opinion, suggestions}
        "transcript": transcript,
        "npcs": [dict(n) for n in npc_rows],  # [{npc_id,name,display_name,role_label,avatar}]
    }


def clear() -> int:
    """清空全部已结束会话(含 transcript 与评审),返回删除的会话数。"""
    return db_clear_history()