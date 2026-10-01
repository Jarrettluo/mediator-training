"""登录鉴权单元测试（密码散列 + 会话令牌 + HTTP/WS 接口）"""
import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend import config as config_module
from backend import auth as auth_module
from backend import db as db_module
from backend.auth import (
    COOKIE_NAME,
    hash_password, verify_password,
    create_session_token, verify_session_token,
)


# ---------- 密码散列 ----------

def test_password_hash_verify_roundtrip():
    h = hash_password("s3cret-pw")
    assert h.startswith("pbkdf2_sha256$")
    assert verify_password("s3cret-pw", h) is True
    assert verify_password("wrong", h) is False


def test_verify_password_malformed_is_false():
    assert verify_password("x", "") is False
    assert verify_password("x", "pbkdf2_sha256$1000$notb64$zz") is False
    assert verify_password("x", "bcrypt$whatever") is False


# ---------- 会话令牌 ----------

def test_token_roundtrip():
    t = create_session_token("secret", "u_abc")
    assert verify_session_token("secret", t) == "u_abc"


def test_token_tamper_rejected():
    t = create_session_token("secret", "u_abc")
    payload, sig = t.split(".")
    assert verify_session_token("secret", payload + "." + "0" * len(sig)) is None


def test_token_wrong_secret_rejected():
    t = create_session_token("secret-a", "u_abc")
    assert verify_session_token("secret-b", t) is None


def test_token_expired_rejected():
    t = create_session_token("secret", "u_abc", ttl=-1)  # 立即过期
    assert verify_session_token("secret", t) is None


def test_token_none_rejected():
    assert verify_session_token("secret", None) is None


# ---------- HTTP 接口 ----------

@pytest.fixture
def admin_db(monkeypatch, tmp_path):
    """隔离 SQLite 并播种管理员(phone=admin / 密码 test-pw),并固定 secret。"""
    monkeypatch.setattr(config_module.settings, "sqlite_path", str(tmp_path / "test.db"))
    monkeypatch.setattr(config_module.settings, "admin_username", "admin")
    monkeypatch.setattr(config_module.settings, "admin_password_hash", hash_password("test-pw"))
    monkeypatch.setattr(config_module.settings, "session_secret", "test-secret-key")
    db_module.init_db()  # 建表 + 播种 admin(uid=phone='admin')
    auth_module._login_limiter._hits.clear()  # 登录限流是进程级单例,跨测试累计,这里清空
    auth_module._register_limiter._hits.clear()  # 注册限流同样清空
    yield
    db_module.reset_db()


def _admin_cookies():
    token = create_session_token("test-secret-key", "admin")
    return {COOKIE_NAME: token}


def test_login_success_sets_cookie(admin_db):
    client = TestClient(app)
    r = client.post("/api/auth/login", json={"phone": "admin", "password": "test-pw"})
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert body["uid"] == "admin"
    assert body["role"] == "admin"
    assert COOKIE_NAME in r.cookies


def test_login_wrong_password_401(admin_db):
    client = TestClient(app)
    r = client.post("/api/auth/login", json={"phone": "admin", "password": "nope"})
    assert r.status_code == 401


def test_protected_endpoint_requires_auth():
    client = TestClient(app)
    r = client.get("/api/cases")
    assert r.status_code == 401


def test_auth_me_unauthenticated(admin_db):
    client = TestClient(app)
    r = client.get("/api/auth/me")
    assert r.status_code == 200
    assert r.json() == {"authenticated": False}


def test_auth_me_authenticated(admin_db):
    client = TestClient(app)
    client.cookies.set(COOKIE_NAME, _admin_cookies()[COOKIE_NAME])
    r = client.get("/api/auth/me")
    assert r.status_code == 200
    body = r.json()
    assert body["authenticated"] is True
    assert body["uid"] == "admin"
    assert body["role"] == "admin"


def test_login_rate_limited(admin_db):
    client = TestClient(app)
    auth_module._login_limiter._hits.clear()
    for _ in range(5):
        r = client.post("/api/auth/login", json={"phone": "admin", "password": "test-pw"})
        assert r.status_code == 200
    r = client.post("/api/auth/login", json={"phone": "admin", "password": "test-pw"})
    assert r.status_code == 429


def test_ws_rejects_unauthenticated():
    from starlette.testclient import WebSocketDisconnect
    client = TestClient(app)
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect("/ws/sess_nope") as ws:
            ws.receive_json()
    assert exc_info.value.code == 4401


# ---------- 生产机密校验 ----------

def test_validate_prod_secrets_passes_with_valid_config(monkeypatch):
    monkeypatch.setattr(config_module.settings, "session_secret", "a" * 32)
    monkeypatch.setattr(config_module.settings, "admin_password_hash", hash_password("pw"))
    auth_module.validate_prod_secrets()  # 不抛


def test_validate_prod_secrets_rejects_short_secret(monkeypatch):
    monkeypatch.setattr(config_module.settings, "session_secret", "too-short")
    with pytest.raises(RuntimeError, match="SESSION_SECRET"):
        auth_module.validate_prod_secrets()


def test_validate_prod_secrets_rejects_placeholder_secret(monkeypatch):
    monkeypatch.setattr(config_module.settings, "session_secret", "change-me-please")
    with pytest.raises(RuntimeError, match="SESSION_SECRET"):
        auth_module.validate_prod_secrets()


def test_validate_prod_secrets_rejects_bad_hash(monkeypatch):
    monkeypatch.setattr(config_module.settings, "session_secret", "a" * 32)
    monkeypatch.setattr(config_module.settings, "admin_password_hash", "change-me")
    with pytest.raises(RuntimeError, match="ADMIN_PASSWORD_HASH"):
        auth_module.validate_prod_secrets()