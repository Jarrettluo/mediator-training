"""SQLite 数据库初始化与基础操作"""
import os
import sqlite3
from contextlib import contextmanager
from typing import Optional

from backend.config import settings


def get_db_path() -> str:
    return settings.sqlite_path


def get_connection() -> sqlite3.Connection:
    """获取 SQLite 连接(每次新连接, 简单可靠)"""
    conn = sqlite3.connect(get_db_path(), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")  # 允许多读单写
    return conn


def init_db() -> None:
    """初始化数据库表结构"""
    os.makedirs(os.path.dirname(get_db_path()) or ".", exist_ok=True)
    conn = get_connection()
    try:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS sessions (
          session_id TEXT PRIMARY KEY,
          case_id TEXT NOT NULL,
          started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          ended_at TIMESTAMP,
          current_round INTEGER DEFAULT 1,
          status TEXT DEFAULT 'active'
        );

        CREATE TABLE IF NOT EXISTS transcript_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL,
          round INTEGER NOT NULL,
          role TEXT NOT NULL,
          text TEXT NOT NULL,
          npc_id TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (session_id) REFERENCES sessions(session_id)
        );

        CREATE INDEX IF NOT EXISTS idx_transcript_session ON transcript_entries(session_id);
        """)
        conn.commit()
    finally:
        conn.close()


def reset_db() -> None:
    """删除并重建数据库(仅测试用)"""
    path = get_db_path()
    if os.path.exists(path):
        os.remove(path)


def create_session_row(session_id: str, case_id: str) -> None:
    """创建 session 行"""
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO sessions (session_id, case_id) VALUES (?, ?)",
            (session_id, case_id),
        )
        conn.commit()
    finally:
        conn.close()


def get_session(session_id: str) -> Optional[dict]:
    """获取 session 行"""
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM sessions WHERE session_id = ?", (session_id,)
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def append_transcript(
    session_id: str, round_num: int, role: str, text: str, npc_id: Optional[str] = None
) -> None:
    """追加一条 transcript"""
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO transcript_entries (session_id, round, role, text, npc_id) VALUES (?, ?, ?, ?, ?)",
            (session_id, round_num, role, text, npc_id),
        )
        conn.commit()
    finally:
        conn.close()


def get_session_transcript(session_id: str) -> list[dict]:
    """获取 session 的所有 transcript"""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM transcript_entries WHERE session_id = ? ORDER BY id ASC",
            (session_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def end_session(session_id: str, final_round: int) -> None:
    """标记 session 结束"""
    conn = get_connection()
    try:
        conn.execute(
            "UPDATE sessions SET ended_at = CURRENT_TIMESTAMP, current_round = ?, status = 'ended' WHERE session_id = ?",
            (final_round, session_id),
        )
        conn.commit()
    finally:
        conn.close()