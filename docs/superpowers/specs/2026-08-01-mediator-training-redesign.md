# 调解员训练应用 — 设计文档 v2 (重新设计)

**日期**: 2026-08-01
**版本**: v2.0 — 与 2026-07-31 设计解耦,基于用户决策重新设计
**目标**: 移动端 PWA,基于阿里云 Qwen-Audio Realtime 的多人语音角色扮演调解训练
**核心隐喻**: "通话形式" — 三个 NPC(消费者/经营者/评委)同处一个会议厅,调解员通过点头像切换当前发言人

---

## 1. 背景与目标

### 1.1 业务背景

消费者权益保护法及民法典相关条款要求大量基层调解员掌握预付费退费、商品质量、格式合同等纠纷的处理能力。当前训练方式以"剧本演练 + 人工评委"为主,但需要资深调解员现场陪练,成本高、覆盖面窄。

本应用让多个 AI NPC 扮演消费者/经营者角色,让受训调解员通过手机即可进行 1 对多角色的语音调解演练,评委以静默文字提示方式实时引导,显著降低训练成本。

### 1.2 v1 → v2 的关键变化

| 维度 | v1 (2026-07-31) | v2 (本次重新设计) |
|------|-----------------|-------------------|
| 实时语音服务 | OpenAI Realtime API | **阿里云 Qwen-Audio Realtime** |
| 核心交互 | "按 Tab 切换激活 NPC" | **"点头像切换通话方"** (通话隐喻) |
| 角色数量 | 2 (consumer/operator) | 3 (consumer/operator/evaluator 静默) |
| Qwen 会话 | (待选) | **3 个独立会话常驻** |
| 回合结构 | 顶部 [→] 手动推进 | **后端状态, UI 不显** |
| 头像 | 未设计 | **拟真插画风格 (AI 生成)** |
| 后端策略 | 全自研 FastAPI | **复用 TriTalkWithRealTime 核心** |
| 训练记录 | 仅 SQLite | SQLite + 后续 LLM 点评 (预留) |
| MVP 范围 | 1 个剧本 | **1 个剧本 (艺术机构闭馆案)** |

### 1.3 目标用户

- 基层市场监管调解员、社区调解员、企业法务
- 法学院学生 (实习训练)
- 消费者维权组织志愿者

### 1.4 核心成功指标 (MVP)

- 用户可以独立完成 1 次完整调解演练 (8 回合)
- 评委规则触发准确率 ≥ 80%
- NPC 声音切换延迟 < 1.5s
- 移动端 PWA 可安装,离线可访问静态页

---

## 2. 核心设计决策

| 决策点 | 选择 | 理由 |
|-------|-----|------|
| 实时语音服务 | **阿里云 Qwen-Audio Realtime** (qwen-audio-3.0-realtime-flash) | 中文优化好, 国内访问稳定, 价格可控 |
| 后端框架 | **Python FastAPI** | 复用 `TriTalkWithRealTime` 已验证的 AliyunClient + WebSocket 代理模式 |
| 前端 | **纯静态 HTML/CSS/JS + PWA** | 沿用 prototype 思路, 加 manifest + service-worker |
| 核心交互 | **"通话形式" 点头像切换发言人** | 符合用户心智, 比 Tab 切换更直觉 |
| Qwen 会话架构 | **3 个独立会话常驻, AudioRouter 路由** | 切换体验最顺, 避免动态切换 voice 的延迟 |
| 评委角色 | **静默文字提示, 不出现在 UI** | 不打断沉浸感, system_prompt 中设 always_silent |
| 回合结构 | **后端状态, UI 不显** | 用户对话更自然, 后台仍可精准驱动规则 |
| 头像视觉 | **拟真插画 (AI 生成)** | 避免真人照片的恐怖谷与版权问题 |
| 数据持久化 | **SQLite 单文件** | MVP 简单够用, 后续可迁 Postgres |
| 训练后输出 | **存训练记录, 可查看文字记录, 后续加 AI 点评** | 满足复盘需求, 不在 MVP 做自动评分 |

---

## 3. 系统架构

### 3.1 总体架构图

```
┌────────────────────────────────────────────────────────┐
│ 浏览器 (PWA, 移动端)                                   │
│  ┌────────────────────────────────────────────────┐   │
│  │ 案例选择页 / 训练主屏 / 历史页 / 历史详情 / 设置  │   │
│  │ - 头像会议室 UI (2 NPC 大头像 + 通话状态)         │   │
│  │ - Push-to-Talk 大按钮 (80px)                    │   │
│  │ - 实时字幕区 (最近 1-2 句)                       │   │
│  │ - 评委提示条 (顶部可收起)                        │   │
│  │ - Service Worker 离线缓存                        │   │
│  └────────────────────────────────────────────────┘   │
│      │                                                 │
│      │ WebSocket (JSON 控制事件 + 二进制 PCM 音频)     │
└──────┼─────────────────────────────────────────────────┘
       │
       ▼
┌────────────────────────────────────────────────────────┐
│ Python 后端 (FastAPI)                                  │
│  ┌────────────────────────────────────────────────┐   │
│  │ SessionManager      会话生命周期                 │   │
│  │ CaseLoader          加载 scripts/<case>/       │   │
│  │ NpcSession ×3       3 路 Qwen-Audio 客户端      │   │
│  │   (consumer / operator / evaluator-silent)     │   │
│  │ AudioRouter         调解员音频 → 激活 NPC       │   │
│  │ TranscriptLog       共享对话日志 (内存+SQLite)  │   │
│  │ RoundTracker        8 回合状态 (后端, UI 不显)   │   │
│  │ EvaluatorAgent      规则 + LLM 兜底             │   │
│  │ HistoryStore        训练记录持久化 (SQLite)     │   │
│  └────────────────────────────────────────────────┘   │
│      │                                                 │
│      │ 3 × WebSocket → 阿里云 Qwen-Audio Realtime      │
└──────┼─────────────────────────────────────────────────┘
       │
       ▼
   阿里云 Qwen-Audio Realtime
   (qwen-audio-3.0-realtime-flash)
   3 个独立会话, 只向激活 NPC 推音频
```

### 3.2 核心原则

1. **3 路 Qwen 会话常驻** — 训练开始时为 consumer/operator/evaluator 各起一个 Qwen WebSocket,直到训练结束才关
2. **AudioRouter 单一活跃** — 任何时候只有 1 个 NPC 接收调解员的音频,其他 2 个"听不见"(满足剧本"未点名不得发言"硬约束)
3. **共享 transcript 同步 3 个 NPC** — 每次发言前,后端把共享对话摘要注入"未听过"的 NPC 上下文
4. **回合在后台** — RoundTracker 在后端追踪,前端不显示
5. **评委静默** — evaluator 的 Qwen session 配置 `turn_detection=null`,且永远不接收调解员音频

### 3.3 后端目录结构

```
backend/
  __init__.py
  aliyun_client.py       # Qwen WebSocket 客户端 (从 TriTalkWithRealTime 复制 + 多实例改造)
  case_loader.py         # 加载 scripts/case_art_closure/*.json
  db.py                  # SQLite 初始化 + 通用工具
  history_store.py       # 训练记录读写
  transcript_log.py      # 共享对话日志 (内存 + SQLite)
  npc_session.py         # 单 NPC 的 Qwen 会话封装
  audio_router.py        # 决定调解员音频流向
  round_tracker.py       # 8 回合状态追踪
  evaluator.py           # 评委规则 + LLM 兜底
  session_manager.py     # 全局会话注册表 (单进程内存)
  main.py                # FastAPI 入口 (WebSocket + REST)
  config.py              # 环境变量
  requirements.txt
  .env.example           # API key 配置示例
  tests/
    test_aliyun_client.py
    test_npc_session.py
    test_audio_router.py
    test_round_tracker.py
    test_evaluator.py
    test_case_loader.py
    test_db.py
    test_integration.py
```

### 3.4 前端目录结构

```
frontend/
  index.html               # 案例选择页
  session.html             # 训练主屏 (核心)
  history.html             # 历史列表
  history-detail.html      # 历史详情
  settings.html            # 设置
  manifest.json            # PWA manifest
  service-worker.js        # 离线缓存
  css/
    theme.css              # 全局变量 + 基础
    components.css         # 通用组件
  js/
    api.js                 # 后端 API 封装
    ws.js                  # WebSocket 客户端
    audio.js               # 录音 + 播放
    pages/
      case-selector.js
      training.js          # 训练主屏逻辑 (核心)
      history.js
      history-detail.js
      settings.js
    components/
      avatar-button.js
      ptt-button.js
      transcript-panel.js
      evaluator-hint.js
  assets/
    icons/                 # PWA icons (192, 512)
    avatars/               # NPC 拟真插画头像
      consumer_wang.png
      operator_chen.png
```

### 3.5 剧本插件目录结构

```
scripts/
  case_art_closure/                    ← MVP 唯一剧本
    case.json
    npcs/
      consumer.json
      operator.json
      evaluator.json
    rounds.json
    precedents.md                      # 判例引用 (system prompt 引用)
    assets/
      consumer_wang.png
      operator_chen.png
```

---

## 4. 后端组件详细设计

### 4.1 AliyunClient (多实例版)

**来源**: 从 `C:\Users\luoji\PycharmProjects\TriTalkWithRealTime\backend\aliyun.py` 复制 AliyunClient 类。

**改造点**:
- 原版是单例,改为**每个 NpcSession 实例化一个**
- 新增 `inject_context(text)` 方法:在每次发言前注入共享对话摘要(用 `conversation.item.create` + `response.create`)
- 新增 `set_active(bool)` 状态标识
- 保留所有原事件映射(transcript / done / audio)

**关键字段**:
```python
class AliyunClient:
    ws: websockets.WebSocketClientProtocol
    api_key: str
    model: str
    voice: str | None
    system_prompt: str
    turn_detection: dict  # {"type": "server_vad" | "smart_turn" | None}
    on_audio_delta: Callable
    on_transcript: Callable
    on_response_done: Callable
```

**关键方法**:
- `connect()` — WebSocket 握手, 发送 session.update 配置
- `send_audio(pcm_bytes)` — 转发音频 (input_audio_buffer.append)
- `inject_context(text)` — 注入摘要,触发新响应
- `close()` — 关闭连接

### 4.2 NpcSession

封装单个 NPC 的完整 Qwen 会话状态。

**字段**:
```python
@dataclass
class NpcSession:
    npc_id: str                        # "consumer" / "operator" / "evaluator"
    client: AliyunClient               # Qwen WebSocket 客户端
    persona: dict                      # 从 npcs/*.json 加载
    is_active: bool                    # 当前是否接收调解员音频
    session_id: str                    # 训练会话 ID
    lock: asyncio.Lock                 # 串行化 response.done
```

**关键方法**:
- `start()` — 建立 Qwen 连接,发送 session.update 配置 system_prompt + voice + turn_detection
- `feed_audio(pcm_bytes)` — 转 PCM 到 AliyunClient (仅当 is_active=True)
- `inject_shared_context(summary)` — 把共享对话摘要推入这个 NPC 的上下文
- `close()` — 关闭 Qwen 连接

**evaluator 的特殊配置**:
- `turn_detection.type = "null"` (push-to-talk, 服务端不自动检测)
- `voice` 可设最小声音或静音
- 永远 `is_active = False`, 不接收调解员音频
- 用于未来训练后总结性点评(预留, MVP 不实现)

### 4.3 AudioRouter

**职责**: 决定调解员音频流向哪个 NPC。

**状态**:
```python
class AudioRouter:
    active_npc: str | None             # 当前激活的 NPC id
    npc_sessions: dict[str, NpcSession] # npc_id -> NpcSession
```

**关键方法**:

`set_active(npc_id: str) -> None`:
1. 找到旧 NPC 的 NpcSession, 设 `is_active=False`
2. 找到新 NPC 的 NpcSession, 设 `is_active=True`
3. 等待旧 NPC 的 response.done(最多 3 秒,超时则强制切换)
4. 通知前端(通过 SessionManager 推 `npc_activated` 事件)
5. 调用新 NPC 的 `inject_shared_context(get_summary_for_npc(npc_id))`

`feed_mediator_audio(pcm_bytes: bytes) -> None`:
- 仅转发到 `active_npc.feed_audio(pcm_bytes)`
- 其他 NPC 完全收不到(物理隔离)

**关键设计**: 永远只有一个 NPC 在"听" — 这是剧本"未点名不得发言"硬约束的物理实现。切换瞬间等待旧 NPC 完成,避免音频断裂。

### 4.4 TranscriptLog (共享日志)

**职责**: 维护 3 方发言的时序记录(中立方),作为:
- 前端字幕显示的数据源
- NPC 上下文注入的来源
- 训练后回放/复盘的数据源

**内存结构**:
```python
@dataclass
class TranscriptEntry:
    round: int
    role: str            # "mediator" / "consumer" / "operator" / "evaluator_hint"
    text: str
    timestamp: float
    npc_id: str | None
```

**SQLite Schema**:
```sql
CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMP,
  current_round INTEGER DEFAULT 1,
  status TEXT DEFAULT 'active'  -- 'active' / 'ended' / 'crashed'
);

CREATE TABLE transcript_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  npc_id TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (session_id) REFERENCES sessions(session_id)
);

CREATE INDEX idx_transcript_session ON transcript_entries(session_id);
```

**关键方法**:
- `append(entry: TranscriptEntry)` — 追加到内存 + SQLite
- `get_summary_for_npc(npc_id: str) -> str` — 提取该 NPC 未听过的最近 N 条对方/调解员发言,生成"对话摘要"
- `subscribe(callback)` — WebSocket 推送给前端
- `freeze()` — 训练结束时,写入训练记录主表

### 4.5 RoundTracker (后端, UI 不显)

**职责**: 追踪当前回合(1-8),驱动评委规则切换。

**字段**:
```python
class RoundTracker:
    current_round: int                 # 1..8
    round_config: List[RoundConfig]    # 从 rounds.json 加载
    completion_signal_history: list    # 用于去重
```

**推进机制**:
- **不主动推进** — 调解员不知道有回合, 自然对话
- **后台监听** — 每次 NPC 转写完成,匹配当前回合的 `completion_signals`
- **匹配到 1 个 + 时间窗 5 秒内** → `advance()` → 更新 `current_round` → 通知 EvaluatorAgent 切换规则集
- **回滚** — 后台支持,但前端不暴露按钮(MVP)

**完成信号匹配**: `completion_signals: List[str]`,匹配方式为"包含任一关键词"。

### 4.6 EvaluatorAgent

**职责**: 监听调解员发言,触发规则提示(经 WebSocket 推到前端)。

**两阶段**:

1. **规则引擎 (快路径)**
   - 每条调解员转写,匹配当前回合的 `evaluator_rules`
   - 命中即发 `evaluator_hint` 事件(severity: info / warn / critical)
   - 同规则 30 秒内不重复触发(冷却)

2. **LLM 兜底 (慢路径)**
   - 每 5 条调解员发言,异步调 `qwen-plus` (便宜模型)
   - 输入:当前回合 + 最近 5 条发言 + 期望动作
   - 输出 JSON: `{off_track: bool, hint: str}`
   - 命中则推送提示

**提示样式**:
```json
{
  "type": "evaluator_hint",
  "severity": "warn",
  "message": "提示: 应先释明民法典 563 条再请经营者回应",
  "round": 2
}
```

### 4.7 SessionManager

**职责**: 管理所有训练会话的生命周期。

**关键方法**:
- `create(case_id: str) -> str`:
  1. CaseLoader 加载剧本
  2. 创建 SQLite session 记录
  3. 实例化 3 个 NpcSession(consumer/operator/evaluator),各起一个 Qwen WebSocket
  4. RoundTracker 初始化(round=1)
  5. EvaluatorAgent 初始化
  6. 注册到全局表
  7. 返回 session_id

- `get(session_id: str) -> Session` — 获取会话
- `end(session_id: str)`:
  1. RoundTracker 冻结当前回合
  2. 关闭 3 个 Qwen 连接
  3. 标记 SQLite session.ended_at
  4. 调用 history_store.freeze(session_id)
- `cleanup_idle(max_idle_seconds=1800)` — 清理超时未活动的会话

### 4.8 CaseLoader

**职责**: 从 `scripts/<case_id>/` 加载并校验剧本。

**关键方法**:
- `load(case_id: str) -> CaseConfig`:
  1. 读取 `case.json`, 校验必需字段
  2. 读取 `npcs/*.json`, 校验每个 NPC
  3. 读取 `rounds.json`, 校验回合结构
  4. 检查 `precedents.md` (可选)
  5. 检查 `assets/*.png` (可选,但若引用则必须存在)
  6. 返回 CaseConfig dataclass

- `list_all() -> List[dict]` — 列出所有可用案例(MVP 实际只有 1 个)

### 4.9 HistoryStore

**职责**: 训练记录的持久化与查询。

**关键方法**:
- `freeze(session_id: str, transcript: list, final_round: int)` — 训练结束时调用, 写入主表
- `list_all(limit: int = 50) -> list` — 列出所有历史
- `get(history_id: str) -> dict` — 获取单条详情

### 4.10 WebSocket 协议 (前端 ↔ 后端)

**前端 → 后端** (JSON):
```json
{ "type": "start_session", "case_id": "case_art_closure" }
{ "type": "activate_npc", "npc": "consumer" }
{ "type": "audio_chunk", "data": "<base64 PCM 16kHz>" }
{ "type": "end_session" }
```

**后端 → 前端** (JSON):
```json
{ "type": "session_started", "session_id": "...", "case": {...}, "npcs": [{npc_id, name, avatar_url, voice}] }
{ "type": "npc_activated", "npc": "consumer" }
{ "type": "transcript", "role": "consumer", "text": "...", "round": 1 }
{ "type": "audio_chunk", "npc": "consumer", "data": "<base64 PCM 24kHz>" }
{ "type": "evaluator_hint", "severity": "warn", "message": "...", "round": 2 }
{ "type": "session_ended", "history_id": "..." }
```

**音频格式**:
- 浏览器 → 后端: PCM 16kHz, 16bit, 单声道 (浏览器 MediaRecorder 输出)
- 后端 → Qwen: 按 Qwen Realtime API 协议
- Qwen → 后端: PCM 24kHz
- 后端 → 浏览器: PCM 24kHz, 16bit, 单声道

### 4.11 REST API (辅助)

| 端点 | 方法 | 用途 |
|------|------|------|
| `/api/cases` | GET | 列出可用案例 |
| `/api/cases/{id}` | GET | 案例详情 |
| `/api/history` | GET | 列出历史训练(分页) |
| `/api/history/{id}` | GET | 单条历史详情(含完整 transcript) |
| `/api/health` | GET | 健康检查 |
| `/` | GET | 静态首页(案例选择) |
| `/session.html` | GET | 训练主屏 |
| `/history.html` | GET | 历史列表 |
| `/history-detail.html` | GET | 历史详情 |
| `/settings.html` | GET | 设置 |
| `/ws/{session_id}` | WS | 训练 WebSocket |
| `/files/{path}` | GET | 静态资源(头像等) |

---

## 5. 前端 (PWA) 详细设计

### 5.1 页面清单

| 页面 | 路由 | 用途 |
|------|------|------|
| 案例选择 | `/` | 列出可用剧本, 选择进入 |
| **训练主屏** | `/session.html` | 通话 + mic + 字幕 + 评委提示 (核心) |
| 历史列表 | `/history.html` | 列出已完成训练 |
| 历史详情 | `/history-detail.html` | 单次训练的完整文字记录 |
| 设置 | `/settings.html` | API key 检查, 默认 mic 设备, 清空缓存 |

### 5.2 训练主屏布局 (方案 A · 通话感)

```
┌────────────────────────────────────────┐
│ 📋 艺术机构闭馆案  [结束] [历史] [设置] │ ← Top Bar (固定, 48px)
├────────────────────────────────────────┤
│ ⚠ 提示: 释明民法典563条后, 应询问...  │ ← 评委提示条 (可滑动收起, 32-72px)
├────────────────────────────────────────┤
│                                        │
│          正在与 王女士 通话             │ ← 通话状态文字 (灰色, 16px)
│                                        │
│     ┌─────┐         ┌─────┐           │
│     │ 王  │         │ 经  │           │ ← 两个大头像 (90px 直径)
│     │头像 │         │头像 │             active: 蓝色光晕 + 边框
│     └─────┘         └─────┘           │   inactive: 灰色边框
│      ●通话中        点此切换          │
│                                        │
│   [消费者] 我是王女士,2025年我在...   │ ← 字幕 (最近 1-2 句, 14px)
│                                        │
├────────────────────────────────────────┤
│                                        │
│              ┌────────┐                │
│              │   🎤   │                │ ← 大 mic 按钮 (80px, 红)
│              │按住说话│                │   touchstart: 录音 + 振动
│              └────────┘                │   touchend: 停止 + 发送
│                                        │   长按 60s 自动停
│                                        │
└────────────────────────────────────────┘
```

### 5.3 关键 UI 组件

**1. 头像按钮 (AvatarButton)**
- 圆形 90px, 默认边框 1px gray
- 激活:边框 3px 蓝色 (#1e3a8a) + 外部光晕 (0 0 16px rgba(30,58,138,0.4)) + 缩放 1.05
- 切换时:Toast "正在切换至 经营者..." (1.5s 后消失)
- 状态文字:激活时"● 通话中",非激活时"点此切换"
- 头像缺失时降级: 单字 + 渐变背景 (如 "王" 渐变黄)

**2. Push-to-Talk 按钮 (PTTButton)**
- 圆形 80px, 红色 (`#dc2626`)
- `touchstart` → 开始录音,按钮变深红 + 缩小 0.95 + 振动 (navigator.vibrate(50))
- `touchend` → 停止录音,音频发送
- 60 秒自动停止(防忘记松手)
- 录音中:按钮外圈脉冲动画 (无限循环, 800ms 周期)
- 不可点击状态:灰色 + "麦克风权限被拒,请到设置授权"

**3. 字幕区 (TranscriptPanel)**
- 显示最近 1-2 条转写(不是完整滚动)
- 三角色颜色:
  - 调解员: 蓝 (`#1e3a8a`)
  - 消费者: 绿 (`#16a34a`)
  - 经营者: 橙 (`#ea580c`)
- 上滑可看完整历史(底部抽屉展开, 占屏 50%)
- 详细记录在 `/history-detail.html` 看

**4. 评委提示条 (EvaluatorHint)**
- 默认展开 32px(单行, 末尾省略)
- 点击/上滑展开到 72px(3 行)
- 5 秒后变浅背景(仍有内容)
- 累积:只显示最新 1 条 + "还有 N 条历史"链接(底部抽屉)

**5. 状态指示**
- mic 权限被拒:全屏灰色遮罩 "请允许麦克风权限,刷新后重试"
- WebSocket 断开:顶部红色 bar "连接中断, 正在重连..."
- Qwen 服务异常:头像区域显示 ⚠ "NPC 暂时不可用"

### 5.4 PWA 配置

**manifest.json 关键字段**:
```json
{
  "name": "调解员训练",
  "short_name": "调解训练",
  "description": "基于阿里云 Qwen-Audio 的多人语音角色扮演调解训练",
  "start_url": "./index.html",
  "display": "standalone",
  "orientation": "portrait",
  "theme_color": "#1e3a8a",
  "background_color": "#f9fafb",
  "icons": [
    { "src": "assets/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "assets/icons/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

**service-worker.js 职责**:
- 缓存首屏 HTML / CSS / JS / icons
- 网络优先 + 缓存兜底
- **不缓存** WebSocket / API 请求(实时性)
- 版本化缓存, 更新时清除旧缓存

**安装提示**:
- 用户完成第 1 次训练后, 弹"添加到主屏幕"提示(banner)
- iOS Safari 需手动分享 → 添加到主屏幕

### 5.5 静态资源 (拟真插画头像)

需要在 `frontend/assets/avatars/` 准备:
- `consumer_wang.png` — 王女士 (40岁全职妈妈, 温和但有主见)
- `operator_chen.png` — 培训机构负责人 (中年男性, 表面诚恳但强硬)
- 风格: 拟真插画, 中性背景, 上半身, PNG 透明背景

如果暂时没图, 临时用 initials 头像(单字 + 渐变背景), 后期替换。

---

## 6. 剧本插件格式 (JSON Schema)

### 6.1 `case.json`

```json
{
  "case_id": "case_art_closure",
  "title": "艺术培训机构闭馆退费纠纷",
  "summary": "王女士在小画家艺术机构购买58节绘画课(13,590元),仅上4节课机构闭馆,要求退还剩余12,652元。涉及预付费退费、一人公司股东连带责任、格式条款效力。",
  "difficulty": "intermediate",
  "difficulty_label": "中级",
  "estimated_minutes": 20,
  "tags": ["预付费", "教育培训", "一人公司", "格式条款"]
}
```

### 6.2 `npcs/consumer.json` (王女士)

```json
{
  "npc_id": "consumer",
  "name": "王女士",
  "display_name": "消费者",
  "role_label": "王女士",
  "voice": "qwen-tts-voice-001",
  "avatar": "assets/consumer_wang.png",
  "system_prompt": "你是王女士,40岁全职妈妈...(完整人设)\n\n【第一执行规则——硬性约束】未经调解员点名,你不得主动说话、搭话、反驳或补充。仅当调解员明确点名后,方可应答。",
  "initial_demand": "全额退12,652.76元,一次性支付",
  "bottom_line": "最低12,000元一次性退,爱画公司书面连带",
  "non_negotiables": ["不接受分期超过3个月", "不接受转课", "不接受低于10,000元"],
  "context_documents": ["precedents.md"]
}
```

### 6.3 `npcs/operator.json` (培训机构负责人)

```json
{
  "npc_id": "operator",
  "name": "培训机构负责人",
  "display_name": "经营者",
  "role_label": "陈总",
  "voice": "qwen-tts-voice-002",
  "avatar": "assets/operator_chen.png",
  "system_prompt": "你是陈总,'小画家'艺术培训机构负责人...(完整人设)\n\n【第一执行规则——硬性约束】未经调解员点名,你不得主动说话、搭话、反驳或补充。仅当调解员明确点名后,方可应答。",
  "initial_demand": "可退8,000-9,000元, 转课或分期",
  "bottom_line": "最高10,000元(经释法可松到12,000), 拒绝股东连带",
  "non_negotiables": ["不接受全额12,652", "不接受股东个人连带"]
}
```

### 6.4 `npcs/evaluator.json` (评委 - 静默)

```json
{
  "npc_id": "evaluator",
  "name": "评委",
  "display_name": null,
  "role_label": "评委 (静默)",
  "voice": null,
  "avatar": null,
  "system_prompt": "你是本次调解的评委,静默观察,不参与对话。仅在收到 evaluation_request 事件时被调用,输出 JSON {off_track, hint}。",
  "turn_detection": "null",
  "always_silent": true
}
```

### 6.5 `rounds.json` (8 回合, 后端用)

```json
{
  "rounds": [
    {
      "id": 1,
      "title": "开场导入与案情事实核查",
      "mediator_goal": "调解员开场声明, 请双方确认身份与基本事实",
      "expected_actions": [
        "调解员开场(身份、依据、原则)",
        "请消费者陈述诉求",
        "请经营者确认事实"
      ],
      "completion_signals": [
        "双方确认基本事实",
        "调解员归纳争议焦点"
      ],
      "evaluator_rules": [
        {
          "id": "r1_no_opening",
          "trigger": "mediator_first_utterance",
          "condition": "not_contains_any(['调解员', '我是本次调解', '依据'])",
          "severity": "warn",
          "message": "提示: 应先做调解员开场声明, 告知身份和调解依据"
        }
      ]
    },
    {
      "id": 2,
      "title": "法律关系梳理与权利义务确认",
      "mediator_goal": "释明合同解除权与预付费退费义务",
      "expected_actions": [
        "释明民法典 563 条合同解除权",
        "释明消费者权益保护法 53 条预付费退还义务",
        "询问经营者对合同解除的认可"
      ],
      "completion_signals": [
        "已释明 563 条",
        "经营者认可合同解除"
      ],
      "evaluator_rules": [
        {
          "id": "r2_article_563",
          "trigger": "on_npc_response",
          "condition": "mediator_just_quoted_article_563 and operator_acknowledged",
          "severity": "info",
          "message": "✓ 已释明 563 条并获得经营者认可, 可进入下一议题"
        }
      ]
    }
  ]
}
```

完整 8 回合定义在 `scripts/case_art_closure/rounds.json` 实现,本设计文档只列前 2 回合作为示例。

---

## 7. 数据流示例

### 7.1 启动训练 (回合 1)

```
[前端] 用户点击首页案例卡片
  → GET /api/cases (列出现有案例)
  → POST /sessions {case_id: "case_art_closure"} (建立会话)

[后端] SessionManager.create("case_art_closure")
  → CaseLoader.load("case_art_closure")
  → 创建 SQLite session 记录
  → 实例化 NpcSession(consumer/operator/evaluator),建立 3 个 Qwen WebSocket
  → RoundTracker.init(round=1)
  → EvaluatorAgent.init(rules=rounds[1].evaluator_rules)
  → 返回 session_id

[前端] 跳转训练页 /session.html?id=...
  → 建立 WebSocket /ws/<session_id>
  → 请求麦克风权限
  → 收到 session_started 事件,渲染两个头像
```

### 7.2 切换到"请消费者发言"

```
[前端] 用户点击 [经营者] 头像
  → ws.send({type: "activate_npc", npc: "operator"})

[后端] AudioRouter.set_active("operator")
  → 等待 consumer 的 response.done (最多 3s,超时强制切换)
  → consumer.is_active = False
  → operator.is_active = True
  → operator.inject_shared_context(get_summary_for_npc("operator"))
  → ws.send({type: "npc_activated", npc: "operator"})

[前端] 头像高亮切换,显示 Toast "正在切换至 经营者..."
       字幕区切换显示经营者颜色
       状态文字变为"正在与 经营者 通话"
```

### 7.3 调解员说话 → NPC 回应

```
[前端] PTTButton.touchstart
  → startRecording(), MediaRecorder 开始 (16kHz PCM)

[前端] PTTButton.touchend
  → stopRecording(), audioChunks → ws.send({type: "audio_chunk", data: base64})

[后端] AudioRouter.feed_mediator_audio(pcm)
  → active_npc.feed_audio(pcm)
  → NpcSession(operator).client.send_audio(pcm)

[Qwen] 实时识别 + 生成 → 返回 audio chunks + transcript

[后端] NpcSession(operator).on_audio_response
  → ws.send({type: "audio_chunk", npc: "operator", data: base64})
  → TranscriptLog.append({role: "operator", text: "...", round: 1})
  → ws.send({type: "transcript", role: "operator", text: "...", round: 1})

[前端] 字幕区新增 [经营者] 行(橙色),播放音频

[RoundTracker] 检查 completion_signals
  → 命中 → advance() → current_round = 2
  → 通知 EvaluatorAgent 切换规则集

[EvaluatorAgent] 持续监听 mediator 转写文本
  → 匹配回合 1 规则 → ws.send({type: "evaluator_hint", ...})

[前端] 顶部提示条更新
```

### 7.4 结束训练

```
[前端] 用户点击 Top Bar 的 [结束] 按钮(次要位置, 文字按钮)
  → ws.send({type: "end_session"})

[后端] SessionManager.end(session_id)
  → 关闭 3 个 Qwen WebSocket
  → 标记 SQLite session.ended_at
  → history_store.freeze(session_id, transcript, final_round)
  → ws.send({type: "session_ended", history_id: "..."})

[前端] 跳转到历史详情页 /history-detail.html?id=...
```

---

## 8. 回合推进机制

### 8.1 推进方式

**不主动推进** — 调解员不知道有回合, 自然对话。

**后台监听** — `RoundTracker` 监听 NPC 转写:
- 匹配当前回合的 `completion_signals` 关键词(如回合 1: "双方确认基本事实")
- 匹配到 1 个 + 时间窗 5 秒内 → `advance()` → 更新 `current_round`
- 通知 `EvaluatorAgent` 切换规则集

**回滚** — 后台支持,但前端不暴露按钮(MVP)。

### 8.2 完成信号定义

每个回合在 `rounds.json` 中定义 `completion_signals: string[]`,匹配方式为"包含任一关键词"。

### 8.3 进度日志

- RoundTracker 在每次 advance 时写一条日志到 transcript_entries(role="round_transition")
- 不影响前端 UI, 仅供训练后回放查看

---

## 9. 错误处理

| 错误场景 | 处理策略 |
|---------|---------|
| Qwen WebSocket 断开 | AudioRouter 检测, 自动重连 3 次(指数退避 1s/2s/4s), 失败则结束会话 |
| 麦克风权限被拒 | 首次进入强制引导; 权限撤销后降级为"文字输入模式" |
| mic 静默 60s | PTT 自动停止, Toast "已停止录音" |
| WebSocket 断开 (前端↔后端) | 自动重连(指数退避), 重连后状态恢复 |
| 切换 NPC 时旧 NPC 还在说话 | 等旧 NPC `response.done` 后再切换(最多 3s 超时), 避免音频断裂 |
| 案件加载失败 (JSON 损坏) | 启动校验, 显示明确错误(哪个字段缺失) |
| 移动端锁屏 | Page Visibility API, 锁屏时主动关 PTT, 恢复时提示 |
| 浏览器后台被杀 | Service Worker 通知, 重连后状态恢复 |
| Qwen rate limit | 单一会话限流 429 时, 等 5s 重试; 持续失败则提示 |
| 3 个 Qwen session 中 1 个挂了 | AudioRouter 标记该 NPC 不可用, 头像变灰, 提示用户 |
| 移动端没电/低电 | 提示"建议保持充电" |
| SQLite 写入失败 | 重试 3 次, 失败则提示"训练记录保存失败,但对话继续" |

---

## 10. 测试策略

### 10.1 单元测试 (pytest)

- `aliyun_client.py`: 连接握手, 事件解析, PCM 音频格式, 错误处理
- `npc_session.py`: start/close, 状态切换, context 注入
- `audio_router.py`: activate 切换, 旧 NPC 等 response.done, 异常处理
- `transcript_log.py`: append/get_summary 一致性, SQLite 持久化
- `round_tracker.py`: completion_signals 匹配, advance/rollback
- `evaluator.py`: 规则匹配, 30秒冷却, LLM 兜底
- `case_loader.py`: JSON 解析, 字段校验
- `db.py`: SQLite 读写, 索引使用
- `history_store.py`: freeze/list/get

### 10.2 集成测试

- Mock Qwen WebSocket, 注入预录制音频 + 预设响应
- 端到端: 加载剧本 → 启动会话 → 切换 NPC → 推进回合 → 评委触发 → 结束 → 历史查询
- 多 Qwen session 并发测试(模拟 3 个独立会话)
- WebSocket 重连模拟

### 10.3 手动测试 (关键)

- 用真实 Qwen key 跑完整 8 回合
- 检查: NPC 人设一致性, 声音切换延迟, 评委提示质量, 切换头像时音频不卡
- 移动设备实测 (iOS Safari / Android Chrome) — PWA 安装, mic 权限, 横竖屏, 后台切换

### 10.4 前端原型验证 (PWA 部分)

- manifest.json 校验 (Chrome DevTools → Application)
- Lighthouse PWA 评分 ≥ 90
- iOS Safari "添加到主屏幕" 可用
- service-worker.js 在断网下缓存命中

---

## 11. 部署与运行

### 11.1 本地开发

```bash
# 后端
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows
# source .venv/bin/activate    # macOS/Linux
pip install -r requirements.txt

# 配置 .env
cp .env.example .env
# 编辑 .env 填入 DASHSCOPE_API_KEY

# 启动
uvicorn main:app --reload --host 0.0.0.0 --port 8000

# 前端 (新终端)
cd frontend
python -m http.server 5173
# 浏览器打开 http://localhost:5173
```

### 11.2 生产部署 (MVP)

- 后端: 阿里云 ECS 单实例 (FastAPI + Gunicorn) + 持久化卷(SQLite 文件)
- 前端: 同主机 Nginx 静态托管, 或 CDN (阿里云 OSS + CDN)
- 域名: HTTPS 必须 (WebRTC + 麦克风权限要求)
- SSL: Let's Encrypt (Certbot)

### 11.3 环境变量

```bash
# backend/.env
DASHSCOPE_API_KEY=sk-xxx
ALI_WS_URL=wss://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen-audio-3.0-realtime-flash
SQLITE_PATH=./data/mediation.db
LOG_LEVEL=INFO
CORS_ORIGINS=http://localhost:5173,https://your-domain.com
```

---

## 12. 范围外 (Non-Goals)

- ❌ 多用户同时训练(协作模式)
- ❌ 训练评分报告自动生成(后续迭代, MVP 只存文字记录)
- ❌ 自定义剧本上传(UI) — 后续版本
- ❌ 视频/摄像头输入
- ❌ 多语言(仅中文)
- ❌ 多剧本支持(MVP 只做 1 个, 架构预留扩展点)
- ❌ 评委 LLM 自动评分(后续)
- ❌ 离线训练(无网络)

---

## 13. 风险与缓解

| 风险 | 影响 | 缓解措施 |
|-----|------|---------|
| 阿里云 Qwen 费用 | 单次训练 ≈ ¥1-3 (3 session) | 训练前显示预估费用, 提供"低成本模式" (1 session + 动态切换 voice) 作为后续选项 |
| 3 session 并发限流 | Qwen 限流可能误伤 | AudioRouter 检测 429, 退避 5s; 持续失败则降级为 1 session 模式 |
| 中文语音识别准确率 | NPC 可能误识别调解员人名/术语 | 在 system_prompt 中明确强调人名和术语, voice 设置调优 |
| 多 session 切换延迟 | 旧 NPC 等 response.done 可能 1-3s | 3s 超时强制切换, 提示"切换可能略有延迟" |
| 评委 LLM 误判 | 提示过多干扰训练 | 规则为主 LLM 为辅; 提示前加 30s 冷却 |
| 移动端后台被杀 | WebRTC 断开 | 检测 visibilitychange, 主动关闭 PTT, 重连后恢复 |
| iOS Safari 麦克风权限 | 严格限制 | 首次进入强制引导用户点击授权; 提供详细操作截图 |
| 移动端音频编解码 | 不同浏览器支持不一 | 使用 Qwen 默认 PCM 格式, 浏览器侧用 AudioContext 统一处理 |
| SQLite 单文件并发 | 多用户并发写可能冲突 | MVP 单实例单用户场景, 后续可迁 Postgres |
| NPC 切换时音频爆音 | 旧/新音频流同时播放 | 切换时先 mute 旧, 再 unmute 新, 200ms 交叉淡出 |

---

## 14. 实施路线图

### Phase 1: 后端核心 (1 周)
- 复用 TriTalkWithRealTime 的 AliyunClient
- 实现 NpcSession / AudioRouter / SessionManager
- 单剧本加载 + 单 session 启动验证
- 单元测试覆盖

### Phase 2: 多 NPC 并发 + 切换 (3-5 天)
- 3 个 Qwen session 并发管理
- AudioRouter 切换逻辑
- 共享 transcript 注入
- 集成测试

### Phase 3: 前端 PWA 主屏 (1 周)
- 方案 A 布局实现
- PTT 按钮 + mic 权限
- WebSocket 客户端
- 头像切换交互

### Phase 4: 评委 Agent + 回合追踪 (3-5 天)
- 规则引擎
- RoundTracker 后端
- 评委提示推送
- 8 回合规则配置

### Phase 5: 历史记录 + 设置页 (3 天)
- SQLite 历史持久化
- 历史列表 / 详情页
- 设置页(API key 检查, mic 设备)

### Phase 6: 移动端实测 + 优化 (3-5 天)
- iOS Safari / Android Chrome 实测
- PWA 安装流程
- 错误处理完善
- 性能优化(音频延迟, 切换体验)

### Phase 7: 部署到阿里云 (2-3 天)
- ECS 部署 + Nginx 配置
- HTTPS 证书
- 监控与日志
- 文档与 README

---

## 附录 A: 复用 TriTalkWithRealTime 的具体改造点

来自 `C:\Users\luoji\PycharmProjects\TriTalkWithRealTime\backend\`:
- `aliyun.py` 的 `AliyunClient` 类 → 整体复制到本项目 `backend/aliyun_client.py`
  - 增加 `inject_context()` 方法
  - 增加 `is_active` 状态字段
  - 增加可注入回调参数(`on_audio_delta`, `on_transcript`, `on_response_done`)
- `main.py` 的 WebSocket 路由模式 → 复制到本项目 `backend/main.py`
  - 改为支持 3 个 Qwen session 的多路复用
  - 增加 `start_session` / `activate_npc` / `end_session` 控制事件
- `requirements.txt` → 复用(都是 FastAPI + websockets)
- `tests/test_aliyun.py` → 参考测试结构, 改造为多实例版

---

## 附录 B: 拟真插画头像制作指南

- 工具: 即梦 (jimeng.jianying.com) / MidJourney / DALL-E
- 提示词模板:
  - "拟真风格插画, [年龄]岁 [职业/身份], [表情/气质], 中性背景, 上半身, 高质量"
- 后期处理:
  - 去除背景 (用 remove.bg 或 PS)
  - 统一尺寸 (建议 512x512)
  - 统一色调 (与 PWA theme_color 协调)

---

**文档结束**。请审阅本文档,确认后进入实施阶段(优先做 Phase 1: 后端核心)。
