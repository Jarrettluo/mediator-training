"""SQLite 数据库初始化与基础操作"""
import json
import os
import secrets
import sqlite3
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
    """初始化数据库表结构,并幂等播种管理员(users 表一行 role='admin')。

    播种内联在此,保证「重置库 → init_db」这一测试/启动通用路径后 users 表
    始终有种子管理员,鉴权依赖(require_auth 查库)才成立。
    """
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

        CREATE TABLE IF NOT EXISTS session_reviews (
          session_id TEXT PRIMARY KEY,
          status TEXT NOT NULL DEFAULT 'pending',
          score INTEGER,
          dimensions TEXT NOT NULL DEFAULT '[]',
          opinion TEXT NOT NULL DEFAULT '',
          suggestions TEXT NOT NULL DEFAULT '',
          model TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (session_id) REFERENCES sessions(session_id)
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

        CREATE TABLE IF NOT EXISTS cases (
          case_id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          difficulty TEXT NOT NULL,
          difficulty_label TEXT NOT NULL,
          estimated_minutes INTEGER NOT NULL,
          tags TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'seed',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS case_npcs (
          case_id TEXT NOT NULL,
          npc_id TEXT NOT NULL,
          name TEXT NOT NULL,
          display_name TEXT,
          role_label TEXT NOT NULL,
          voice TEXT,
          avatar TEXT,
          gender TEXT,
          system_prompt TEXT NOT NULL,
          initial_demand TEXT,
          bottom_line TEXT,
          non_negotiables TEXT,
          turn_detection TEXT NOT NULL DEFAULT 'server_vad',
          PRIMARY KEY (case_id, npc_id),
          FOREIGN KEY (case_id) REFERENCES cases(case_id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS users (
          uid TEXT PRIMARY KEY,
          phone TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          nickname TEXT,
          role TEXT NOT NULL DEFAULT 'mediator',
          status TEXT NOT NULL DEFAULT 'active',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          last_login_at TIMESTAMP
        );
        """)
        _migrate(conn)
        conn.commit()
    finally:
        conn.close()
    seed_admin()


def _migrate(conn: sqlite3.Connection) -> None:
    """幂等迁移:为既有库补列(项目无迁移框架, ALTER 前先查表结构)。"""
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(sessions)").fetchall()}
    if "username" not in cols:
        conn.execute("ALTER TABLE sessions ADD COLUMN username TEXT")
    case_cols = {row["name"] for row in conn.execute("PRAGMA table_info(cases)").fetchall()}
    if "uploaded_by" not in case_cols:
        conn.execute("ALTER TABLE cases ADD COLUMN uploaded_by TEXT")
    npc_cols = {row["name"] for row in conn.execute("PRAGMA table_info(case_npcs)").fetchall()}
    if "gender" not in npc_cols:
        conn.execute("ALTER TABLE case_npcs ADD COLUMN gender TEXT")


def reset_db() -> None:
    """删除并重建数据库(仅测试用)"""
    path = get_db_path()
    if os.path.exists(path):
        os.remove(path)


def create_session_row(session_id: str, case_id: str, username: Optional[str] = None) -> None:
    """创建 session 行。username 为训练人员 uid,老库无此列时靠 _migrate 补齐。"""
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO sessions (session_id, case_id, username) VALUES (?, ?, ?)",
            (session_id, case_id, username),
        )
        conn.commit()
    finally:
        conn.close()


# ---------- 用户(users) ----------

def seed_admin() -> None:
    """幂等播种管理员:按 .env 的 admin_username / admin_password_hash 维护一行 role='admin'。

    - uid == phone == admin_username,保证老历史 sessions.username='admin' 与新会话连续;
    - 已存在时只刷新 password_hash(改 .env 密码后重启生效),绝不覆盖 role/status(防误降权)。
    """
    uid = settings.admin_username
    conn = get_connection()
    try:
        exists = conn.execute("SELECT uid FROM users WHERE uid = ?", (uid,)).fetchone()
        if exists:
            conn.execute(
                "UPDATE users SET password_hash = ? WHERE uid = ?",
                (settings.admin_password_hash, uid),
            )
        else:
            conn.execute(
                "INSERT INTO users (uid, phone, password_hash, nickname, role, status)"
                " VALUES (?, ?, ?, ?, 'admin', 'active')",
                (uid, uid, settings.admin_password_hash, "管理员"),
            )
        conn.commit()
    finally:
        conn.close()


def create_user(phone: str, password_hash: str, nickname: Optional[str] = None) -> str:
    """新建调解员账号,返回 uid。role='mediator', status='active'。"""
    uid = f"u_{secrets.token_hex(6)}"
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO users (uid, phone, password_hash, nickname, role, status)"
            " VALUES (?, ?, ?, ?, 'mediator', 'active')",
            (uid, phone, password_hash, nickname or None),
        )
        conn.commit()
        return uid
    finally:
        conn.close()


def get_user_by_uid(uid: str) -> Optional[dict]:
    """按 uid 取用户(含 password_hash,供鉴权内部比对;对外返回前须剔除)。不存在返回 None。"""
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM users WHERE uid = ?", (uid,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_user_by_phone(phone: str) -> Optional[dict]:
    """按手机号取用户(登录用)。不存在返回 None。"""
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM users WHERE phone = ?", (phone,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def _public_user(d: dict) -> dict:
    """剔除 password_hash,返回可公开给前端的用户字段。"""
    d.pop("password_hash", None)
    return d


def list_users(search: str = "", role: str = "", status: str = "") -> list[dict]:
    """列出用户(管理员用),按 search(手机号/昵称 LIKE)、role、status 过滤,附 case_count。"""
    q = (
        "SELECT u.*,"
        "  (SELECT COUNT(*) FROM sessions s WHERE s.username = u.uid) AS case_count"
        " FROM users u WHERE 1=1"
    )
    params: list = []
    if search:
        q += " AND (u.phone LIKE ? OR u.nickname LIKE ?)"
        like = f"%{search}%"
        params += [like, like]
    if role:
        q += " AND u.role = ?"
        params.append(role)
    if status:
        q += " AND u.status = ?"
        params.append(status)
    q += " ORDER BY u.created_at ASC, u.uid ASC"
    conn = get_connection()
    try:
        rows = conn.execute(q, params).fetchall()
        return [_public_user(dict(r)) for r in rows]
    finally:
        conn.close()


def update_user(uid: str, *, role: Optional[str] = None, status: Optional[str] = None) -> bool:
    """更新用户角色/状态。返回是否有行被更新。"""
    sets: list[str] = []
    params: list = []
    if role is not None:
        sets.append("role = ?")
        params.append(role)
    if status is not None:
        sets.append("status = ?")
        params.append(status)
    if not sets:
        return False
    conn = get_connection()
    try:
        cur = conn.execute(
            f"UPDATE users SET {', '.join(sets)} WHERE uid = ?", [*params, uid]
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def update_last_login(uid: str) -> None:
    """登录成功后刷新 last_login_at。"""
    conn = get_connection()
    try:
        conn.execute("UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE uid = ?", (uid,))
        conn.commit()
    finally:
        conn.close()


def update_user_password(uid: str, password_hash: str) -> bool:
    """重置用户密码(管理员用)。返回是否有行被更新。"""
    conn = get_connection()
    try:
        cur = conn.execute(
            "UPDATE users SET password_hash = ? WHERE uid = ?", (password_hash, uid)
        )
        conn.commit()
        return cur.rowcount > 0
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


# ---------- AI 评审(session_reviews) ----------

def upsert_review(
    session_id: str,
    status: str,
    score: Optional[int],
    dimensions: list[dict],
    opinion: str,
    suggestions: str,
    model: Optional[str],
) -> None:
    """插入或覆盖一条评审。status: pending / done / failed。dimensions 为 JSON。"""
    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO session_reviews
              (session_id, status, score, dimensions, opinion, suggestions, model)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET
              status = excluded.status,
              score = excluded.score,
              dimensions = excluded.dimensions,
              opinion = excluded.opinion,
              suggestions = excluded.suggestions,
              model = excluded.model,
              created_at = CURRENT_TIMESTAMP
            """,
            (
                session_id,
                status,
                score,
                json.dumps(dimensions or [], ensure_ascii=False),
                opinion or "",
                suggestions or "",
                model,
            ),
        )
        conn.commit()
    finally:
        conn.close()


def get_review(session_id: str) -> Optional[dict]:
    """取单条评审;不存在返回 None。dimensions 字段反序列化为 list[dict]。"""
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM session_reviews WHERE session_id = ?", (session_id,)
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        d["dimensions"] = json.loads(d["dimensions"] or "[]")
        return d
    finally:
        conn.close()


def clear_history() -> int:
    """清空全部已结束会话(及其 transcript / 评审),返回删除的会话数。

    未开 PRAGMA foreign_keys,故先显式删子表再删 sessions;只清 ended_at IS NOT NULL。
    """
    conn = get_connection()
    try:
        ended = "SELECT session_id FROM sessions WHERE ended_at IS NOT NULL"
        conn.execute(f"DELETE FROM transcript_entries WHERE session_id IN ({ended})")
        conn.execute(f"DELETE FROM session_reviews WHERE session_id IN ({ended})")
        cur = conn.execute("DELETE FROM sessions WHERE ended_at IS NOT NULL")
        conn.commit()
        return cur.rowcount
    finally:
        conn.close()


# ---------- 案例库(cases + case_npcs) ----------

def upsert_case(
    case_id: str,
    title: str,
    summary: str,
    difficulty: str,
    difficulty_label: str,
    estimated_minutes: int,
    tags: list[str],
    source: str,
    npcs: list[dict],
    uploaded_by: Optional[str] = None,
) -> None:
    """插入或覆盖一个案例(含其 NPC 列表)。幂等:同 case_id 覆盖,先删旧 NPC 再插。

    uploaded_by 仅在首次插入时写入;覆盖(如重启 re-seed)不吃 excluded.uploaded_by,
    因此保留最初的上传人。
    """
    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO cases (case_id, title, summary, difficulty, difficulty_label,
                               estimated_minutes, tags, source, uploaded_by, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(case_id) DO UPDATE SET
              title = excluded.title,
              summary = excluded.summary,
              difficulty = excluded.difficulty,
              difficulty_label = excluded.difficulty_label,
              estimated_minutes = excluded.estimated_minutes,
              tags = excluded.tags,
              source = excluded.source,
              updated_at = CURRENT_TIMESTAMP
            """,
            (
                case_id, title, summary, difficulty, difficulty_label,
                estimated_minutes, json.dumps(tags, ensure_ascii=False), source, uploaded_by,
            ),
        )
        conn.execute("DELETE FROM case_npcs WHERE case_id = ?", (case_id,))
        for n in npcs:
            conn.execute(
                """
                INSERT INTO case_npcs (case_id, npc_id, name, display_name, role_label,
                                       voice, avatar, gender, system_prompt, initial_demand,
                                       bottom_line, non_negotiables, turn_detection)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    case_id,
                    n["npc_id"],
                    n["name"],
                    n.get("display_name"),
                    n["role_label"],
                    n.get("voice"),
                    n.get("avatar"),
                    n.get("gender"),
                    n["system_prompt"],
                    n.get("initial_demand"),
                    n.get("bottom_line"),
                    json.dumps(n.get("non_negotiables") or [], ensure_ascii=False),
                    n.get("turn_detection", "server_vad"),
                ),
            )
        conn.commit()
    finally:
        conn.close()


def _row_to_case(case_row: dict, npc_rows: list[dict]) -> dict:
    """把 cases 行 + case_npcs 行组装成 dict(JSON 字段反序列化)。"""
    case = dict(case_row)
    case["tags"] = json.loads(case["tags"] or "[]")
    case["npcs"] = []
    for nr in npc_rows:
        n = dict(nr)
        n["non_negotiables"] = json.loads(n["non_negotiables"] or "[]")
        case["npcs"].append(n)
    return case


def list_cases_from_db() -> list[dict]:
    """列出所有案例(含 NPC 列表),按创建时间 + case_id 升序。"""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM cases ORDER BY created_at ASC, case_id ASC"
        ).fetchall()
        cases = []
        for r in rows:
            npc_rows = conn.execute(
                "SELECT * FROM case_npcs WHERE case_id = ? ORDER BY npc_id ASC",
                (r["case_id"],),
            ).fetchall()
            cases.append(_row_to_case(dict(r), [dict(n) for n in npc_rows]))
        return cases
    finally:
        conn.close()


def get_case_from_db(case_id: str) -> Optional[dict]:
    """按 case_id 取案例(含 NPC 列表),不存在返回 None。"""
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM cases WHERE case_id = ?", (case_id,)
        ).fetchone()
        if not row:
            return None
        npc_rows = conn.execute(
            "SELECT * FROM case_npcs WHERE case_id = ? ORDER BY npc_id ASC",
            (case_id,),
        ).fetchall()
        return _row_to_case(dict(row), [dict(n) for n in npc_rows])
    finally:
        conn.close()


def delete_case_from_db(case_id: str) -> None:
    """删除案例(NPC 行靠外键级联,但为兼容关闭外键的连接这里显式删)。"""
    conn = get_connection()
    try:
        conn.execute("DELETE FROM case_npcs WHERE case_id = ?", (case_id,))
        conn.execute("DELETE FROM cases WHERE case_id = ?", (case_id,))
        conn.commit()
    finally:
        conn.close()