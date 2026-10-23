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

    # CORS (逗号分隔;同时支持 HTTP :8000 开发 与 HTTPS :8443 手机/局域网)
    cors_origins: str = (
        "http://localhost:5173,"
        "http://localhost:8000,"
        "http://127.0.0.1:8000,"
        "https://localhost:8443,"
        "https://127.0.0.1:8443"
    )

    # 登录鉴权
    session_secret: str                      # 签名会话 Cookie 的 HMAC 密钥（必填，生产用随机长串）
    admin_username: str = "admin"            # 管理员用户名
    admin_password_hash: str                 # 管理员密码的 PBKDF2 散列（必填）
    secure_cookies: bool = False             # HTTPS 部署时置 True，让 Cookie 带 Secure 标记

    # 并发训练会话上限(每次会话 eager 建 2 条上游 WS,封顶防资源耗尽)
    max_active_sessions: int = 10

    # 语音断句(VAD)调优 — 2026-10-23:弱麦/带停顿语速(典型安卓机)场景,
    # 断句静音从 800ms 放宽到 1200ms,减少「话说一半、停顿被切成两段」。
    # 官方取值范围 [200, 6000],对话推荐 400-800;弱麦/慢语速可再放宽。
    vad_silence_duration_ms: int = 1200
    # VAD 灵敏度 [-1.0, 1.0],越低越灵敏(弱麦更易触发,背景噪声同样更易触发)。默认 0.5。
    vad_threshold: float = 0.5

    # LLM 文本解析(Anthropic 兼容 /v1/messages,供「上传剧本 → AI 解析」使用)
    # 三个字段任一为空 → 解析功能禁用(接口返回 503),不影响其余功能。
    llm_base_url: str = ""         # 例 https://xxx.cn-beijing.maas.aliyuncs.com/apps/anthropic
    llm_api_key: str = ""          # 文本模型 key(可不同于 DashScope key)
    llm_model: str = "deepseek-v4-pro-0813"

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