"""应用配置 - 从环境变量加载"""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """应用配置"""
    # 阿里云
    dashscope_api_key: str
    ali_ws_url: str

    # 调解员专用实时 ASR(自动路由的耳朵)。默认走 DashScope run-task 协议。
    asr_ws_url: str = "wss://dashscope.aliyuncs.com/api-ws/v1/inference"
    asr_model: str = "fun-asr-realtime"
    # 句尾断句静音阈值(ms)。上游默认 1300。原来设 500 想更跟手,但实测太激进:
    # 调解员想词时停 0.8~1.2s 就会被切成两半(「你怎么？」「是」这种碎句占 33%),
    # 每半句还各触发一次路由,结果 NPC 对着半句话就开答、后半句变 deferred 迟到。
    # 实测边界(probe_boundary,合成语料): 阈值 800 时停顿≥900ms 就切,1000 → ≥1100ms,
    # 1200 → ≥1300ms。1000ms 兼顾跟手与完整。
    asr_sentence_silence_ms: int = 1000

    # 自动路由:调解员说完一句 → 判该谁说 → 自动切人 + 触发响应
    # 默认关:老的手动切标签流程不变;dev/试验环境在 .env 里置 AUTO_ROUTE=true 开启。
    auto_route: bool = False
    # 路由判定用的小模型(0/1/2 单 token 输出)。留空则用 llm_model。
    router_model: str = "deepseek-v4.1-flash"
    # 路由判定的超时(秒)。超时直接走规则兜底,不能卡住对话。
    router_timeout: float = 2.5
    # NPC 上游「180s 无响应即断」的保活间隔(秒)。实测 session.update 心跳不扰动上下文。
    npc_ping_seconds: float = 45.0
    # ASR 上游「23s 无音频即 task-failed」的静音保活间隔(秒)
    asr_silence_keepalive_seconds: float = 1.0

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