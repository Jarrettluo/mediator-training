"""登录鉴权单元测试（密码散列 + 会话令牌）"""
import pytest
from backend.auth import (
    hash_password, verify_password,
    create_session_token, verify_session_token,
)


def test_password_hash_verify_roundtrip():
    h = hash_password("s3cret-pw")
    assert h.startswith("pbkdf2_sha256$")
    assert verify_password("s3cret-pw", h) is True
    assert verify_password("wrong", h) is False


def test_verify_password_malformed_is_false():
    assert verify_password("x", "") is False
    assert verify_password("x", "pbkdf2_sha256$1000$notb64$zz") is False
    assert verify_password("x", "bcrypt$whatever") is False


def test_token_roundtrip():
    t = create_session_token("secret", "admin")
    assert verify_session_token("secret", t) == "admin"


def test_token_tamper_rejected():
    t = create_session_token("secret", "admin")
    payload, sig = t.split(".")
    assert verify_session_token("secret", payload + "." + "0" * len(sig)) is None


def test_token_wrong_secret_rejected():
    t = create_session_token("secret-a", "admin")
    assert verify_session_token("secret-b", t) is None


def test_token_expired_rejected():
    t = create_session_token("secret", "admin", ttl=-1)  # 立即过期
    assert verify_session_token("secret", t) is None


def test_token_none_rejected():
    assert verify_session_token("secret", None) is None