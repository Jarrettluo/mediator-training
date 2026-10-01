"""登录鉴权：多用户(users 表) + HMAC 签名 HttpOnly Cookie 会话。

零第三方依赖（stdlib hmac/hashlib/secrets/base64）。
- 密码：PBKDF2-SHA256 加盐，自描述字符串格式，比较走常数时间。
- 会话：Cookie = base64(payload).hmac，payload 含 {uid, exp}，验签 + 验过期。
- require_auth 查库校验 status='active' 并返回 {uid, phone, nickname, role}；
  require_admin 复用前者，非 admin 角色 403。
"""
import base64
import hashlib
import hmac
import secrets
import time
from typing import Optional

from fastapi import Depends, HTTPException, Request

from backend.config import settings
from backend.db import get_user_by_uid

COOKIE_NAME = "mt_session"
SESSION_TTL_SECONDS = 7 * 24 * 3600  # 7 天
PBKDF2_ITERATIONS = 120_000


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


# ---------- 密码 ----------

def hash_password(
    plaintext: str,
    *,
    iterations: int = PBKDF2_ITERATIONS,
    salt: Optional[bytes] = None,
) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", plaintext.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64(salt)}${dk.hex()}"


def verify_password(plaintext: str, stored: str) -> bool:
    try:
        algo, iters_s, salt_b64, hash_hex = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iters_s)
        salt = _unb64(salt_b64)
        expected = bytes.fromhex(hash_hex)
    except (ValueError, TypeError):
        return False
    dk = hashlib.pbkdf2_hmac("sha256", plaintext.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(dk, expected)


# ---------- 会话令牌 ----------

def _sign(secret: bytes, payload_b64: str) -> str:
    return hmac.new(secret, payload_b64.encode("ascii"), hashlib.sha256).hexdigest()


def create_session_token(secret: str, subject: str, ttl: int = SESSION_TTL_SECONDS) -> str:
    """签发会话令牌。subject 为用户 uid(uid 不含 '.',rsplit('.',1) 安全)。"""
    payload = f"{subject}.{int(time.time()) + ttl}"
    payload_b64 = _b64(payload.encode("utf-8"))
    return f"{payload_b64}.{_sign(secret.encode('utf-8'), payload_b64)}"


def verify_session_token(secret: str, token: Optional[str]) -> Optional[str]:
    if not token:
        return None
    try:
        payload_b64, sig = token.split(".", 1)
    except ValueError:
        return None
    if not hmac.compare_digest(sig, _sign(secret.encode("utf-8"), payload_b64)):
        return None
    try:
        subject, exp_s = _unb64(payload_b64).decode("utf-8").rsplit(".", 1)
        exp = int(exp_s)
    except (ValueError, UnicodeDecodeError):
        return None
    if time.time() > exp:
        return None
    return subject


# ---------- FastAPI 依赖 ----------

def require_auth(request: Request) -> dict:
    """验签 cookie → 查库校验状态,返回可公开的用户字段 {uid, phone, nickname, role}。

    身份只认 session cookie,绝不认 URL 参数。禁用用户在此拦截(401)。
    """
    uid = verify_session_token(settings.session_secret, request.cookies.get(COOKIE_NAME))
    if not uid:
        raise HTTPException(status_code=401, detail="未登录")
    user = get_user_by_uid(uid)
    if not user or user.get("status") != "active":
        raise HTTPException(status_code=401, detail="未登录或账号已禁用")
    return {
        "uid": user["uid"],
        "phone": user["phone"],
        "nickname": user.get("nickname"),
        "role": user["role"],
    }


def require_admin(user: dict = Depends(require_auth)) -> dict:
    """管理员专用依赖:非 admin 角色 403。复用 require_auth 的查库结果,不重复查库。"""
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="需要管理员权限")
    return user


# ---------- 登录限流（进程内，按 IP，5 次/分钟） ----------

class _RateLimiter:
    def __init__(self, max_attempts: int = 5, window_seconds: int = 60):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._hits: dict[str, list[float]] = {}

    def allow(self, key: str) -> bool:
        now = time.time()
        self._sweep(now)
        cutoff = now - self.window_seconds
        hits = [t for t in self._hits.get(key, []) if t > cutoff]
        if hits:
            self._hits[key] = hits
            if len(hits) >= self.max_attempts:
                return False
        else:
            self._hits.pop(key, None)
        hits.append(now)
        self._hits[key] = hits
        return True

    def _sweep(self, now: float) -> None:
        """键数超阈值时删掉一天以上无活动的键,防止 IP 无限增长导致内存缓增。"""
        if len(self._hits) <= 1024:
            return
        for k in [k for k, v in self._hits.items() if not any(t > now - 86400 for t in v)]:
            self._hits.pop(k, None)


_login_limiter = _RateLimiter()
# 注册限流:更宽松(10 次/分钟),挡的是恶意批量建号(每次注册都要跑 PBKDF2,有 CPU 成本)。
_register_limiter = _RateLimiter(max_attempts=10, window_seconds=60)


def is_login_allowed(ip: str) -> bool:
    return _login_limiter.allow(ip)


def is_register_allowed(ip: str) -> bool:
    return _register_limiter.allow(ip)


# ---------- 生产机密校验 ----------

def _is_valid_password_hash(stored: str) -> bool:
    """校验 admin_password_hash 是否是可解析的 PBKDF2-SHA256 自描述串。

    只验结构(pbkdf2_sha256$<int iters>$<base64 salt>$<32 字节 hex>),不验具体密码。
    """
    try:
        algo, iters_s, salt_b64, hash_hex = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iters_s)
        salt = _unb64(salt_b64)
        expected = bytes.fromhex(hash_hex)
    except (ValueError, TypeError):
        return False
    return iterations >= 1 and len(salt) >= 8 and len(expected) == 32


def validate_prod_secrets() -> None:
    """启动前校验机密配置,拒绝占位/弱值,防攻击者用默认密钥伪造登录。

    失败即抛 RuntimeError(fail-fast),让部署者修 .env 而不是带着占位密钥上线。
    """
    secret = (settings.session_secret or "").strip()
    if not secret or len(secret) < 16 or secret.lower().startswith("change-me"):
        raise RuntimeError(
            "SESSION_SECRET 缺失、短于 16 字符、或仍是占位值。"
            "请生成强随机密钥(如 `openssl rand -hex 32`)写入 .env。"
        )
    if not _is_valid_password_hash(settings.admin_password_hash):
        raise RuntimeError(
            "ADMIN_PASSWORD_HASH 不是合法的 PBKDF2-SHA256 散列。"
            "请用 scripts/gen_password_hash.py 生成。"
        )