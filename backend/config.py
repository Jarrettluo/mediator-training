"""应用配置 - 从环境变量加载"""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """应用配置"""
    # 阿里云
    dashscope_api_key: str
    ali_ws_url: str

    # 数据库
    sqlite_path: str = "./data/mediation.db"

    # 日志
    log_level: str = "INFO"

    # CORS
    cors_origins: str = "http://localhost:5173"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
    )

    @property
    def cors_origin_list(self) -> list[str]:
        """CORS 源列表"""
        return [s.strip() for s in self.cors_origins.split(",") if s.strip()]


# 全局单例
settings = Settings()