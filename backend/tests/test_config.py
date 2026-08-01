"""测试配置加载"""
import pytest
from backend.config import Settings


def test_settings_loads_from_env(mock_settings):
    """设置应能从环境变量加载"""
    settings = Settings()
    assert settings.dashscope_api_key == "sk-test-mock-key"
    assert "test-model" in settings.ali_ws_url
    assert settings.log_level == "WARNING"


def test_cors_origin_list(mock_settings):
    """CORS 源应被解析为列表"""
    settings = Settings()
    assert settings.cors_origin_list == ["http://localhost:5173"]


def test_missing_api_key_raises():
    """缺少 API key 时应报错"""
    import os
    for k in ["DASHSCOPE_API_KEY", "ALI_WS_URL"]:
        os.environ.pop(k, None)
    with pytest.raises(Exception):
        Settings()