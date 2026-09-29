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