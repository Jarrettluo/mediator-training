"""pytest 全局 fixtures"""
import os
import sys
import pytest
from pathlib import Path

# 把 backend/ 加入 sys.path,这样 `from backend.xxx import` 能工作
BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

# 在导入 config 之前,设置必需的环境变量(否则模块级 Settings() 会失败)
os.environ.setdefault("DASHSCOPE_API_KEY", "sk-test-mock-key")
os.environ.setdefault("ALI_WS_URL", "wss://test.example.com/api-ws/v1/realtime?model=test-model")
os.environ.setdefault("LOG_LEVEL", "WARNING")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:5173")
os.environ.setdefault("SESSION_SECRET", "test-secret-key")
os.environ.setdefault("ADMIN_PASSWORD_HASH", "pbkdf2_sha256$120000$aW50ZWdyYXRpb24tc2FsdA$7b62432fc29f31a6ab0b23cb4d78b4d5ba8081a2ce61907f273e7b1b8b281371")

# ⚠️ 测试必须用自己的临时 SQLite，否则 reset_db() 会删掉开发库 data/mediation.db。
# settings 是模块级单例（导入时就固定了 sqlite_path），后续 monkeypatch.setenv 无效，
# 所以必须在这里、在导入 backend 之前设好。
import tempfile
os.environ.setdefault(
    "SQLITE_PATH", os.path.join(tempfile.mkdtemp(prefix="trainning-tests-"), "test.db")
)


@pytest.fixture
def tmp_sqlite_path(tmp_path):
    """提供临时 SQLite 路径"""
    return str(tmp_path / "test.db")


@pytest.fixture
def mock_settings(monkeypatch, tmp_path):
    """mock 必需的环境变量"""
    monkeypatch.setenv("DASHSCOPE_API_KEY", "sk-test-mock-key")
    monkeypatch.setenv("ALI_WS_URL", "wss://test.example.com/api-ws/v1/realtime?model=test-model")
    monkeypatch.setenv("SQLITE_PATH", str(tmp_path / "test.db"))
    monkeypatch.setenv("LOG_LEVEL", "WARNING")
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5173")


@pytest.fixture
def auth_token():
    """一个用测试 secret 签出的有效登录 token，返回 (cookie_name, token)。"""
    from backend.auth import create_session_token, COOKIE_NAME
    from backend.config import settings
    return COOKIE_NAME, create_session_token(settings.session_secret, settings.admin_username)


@pytest.fixture
def authed_client(auth_token):
    """已带 mt_session cookie 的 TestClient，直接能通过 require_auth。"""
    from fastapi.testclient import TestClient
    from backend.main import app
    cookie_name, token = auth_token
    client = TestClient(app)
    client.cookies.set(cookie_name, token)
    return client