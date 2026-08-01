# 调解员训练应用 — 设计文档

**日期**: 2026-07-31
**目标**: 移动端 PWA,基于 OpenAI Realtime API 的多方角色扮演调解训练系统
**用户**: 担任调解员,通过语音与 NPC 对话;评委静默引导

---

## 1. 背景与目标

### 1.1 业务背景

消费者权益保护法及民法典相关条款要求大量基层调解员掌握预付费退费、商品质量、格式合同等纠纷的处理能力。当前训练方式以"剧本演练 + 人工评委"为主,但需要资深调解员在场地现场陪练,成本高、覆盖面窄。

本应用通过 OpenAI Realtime API 让多个 AI NPC 扮演消费者/经营者/评委角色,让受训调解员通过手机即可进行 1 对多角色的语音调解演练,评委以静默文字提示方式实时引导,显著降低训练成本。

### 1.2 目标用户

- 基层市场监管调解员、社区调解员、企业法务
- 法学院学生 (实习训练)
- 消费者维权组织志愿者

### 1.3 核心成功指标

- 用户可以独立完成 1 次完整调解演练 (8 回合)
- 评委规则触发准确率 ≥ 80%
- NPC 声音延迟 < 800ms
- 移动端 PWA 安装率 ≥ 60%

---

## 2. 核心设计决策

| 决策点 | 选择 | 理由 |
|-------|-----|------|
| 平台 | **移动端 PWA** | 用户场景为随时随地训练,无需下载应用;可"添加到主屏幕" |
| 交互方式 | **语音 + 文字记录** | 真实调解场景;字幕便于训练复盘 |
| 角色切换 | **显式按钮切换** (移动端为大尺寸 Tab) | 严格匹配剧本"未点名不得发言"的硬约束 |
| 评委介入 | **静默文字提示** | 不打断沉浸感;MVP 阶段不自动生成评分报告 |
| 后端 | **Python (FastAPI)** | OpenAI SDK 生态成熟;易于剧本加载、SQLite 集成 |
| 前端 | **Web (PWA)** | 浏览器 WebRTC 客户端 + Service Worker 安装 |
| 剧本加载 | **JSON 多文件插件式** (per-case 目录) | 后续可扩展多种调解案 |
| 对话持久化 | **SQLite** | 训练后可查询、回放、评分 |
| 评委 Agent | **规则引擎 + LLM 兜底** | 规则快速零成本,LLM 处理模糊地带 |
| 架构模式 | **每 NPC 独立 Realtime 会话 + 中央编排** | 唯一满足剧本硬约束且保证角色一致性的方案 |

---

## 3. 系统架构

### 3.1 总体架构图

```
┌──────────────────────────────────────────────┐
│ 移动端 PWA (浏览器)                          │
│  ┌────────────────────────────────────────┐  │
│  │ Speaker Tabs [消费者|经营者] (大尺寸) │  │
│  │ 字幕区 (滚动三方记录)                   │  │
│  │ 评委提示面板 (底部抽屉)                 │  │
│  │ 回合指示 (顶部, 可手动推进)            │  │
│  │ [🎤 按住说话] (Push-to-Talk)           │  │
│  └────────────────────────────────────────┘  │
│      │                                       │
│      │ WebRTC (音频流,动态指向激活NPC会话)   │
│      │ WebSocket (控制事件 + 转写 + 提示)    │
└──────┼───────────────────────────────────────┘
       │
       ▼
┌──────────────────────────────────────────────┐
│ Python 后端 (FastAPI)                        │
│  ┌────────────────────────────────────────┐  │
│  │ Session Manager   会话生命周期           │  │
│  │ Audio Router      音频路由              │  │
│  │ Transcript Log    共享对话日志 (SQLite)  │  │
│  │ Round Tracker     回合推进状态机          │  │
│  │ Evaluator Agent   规则 + LLM 兜底       │  │
│  │ Case Loader       加载 scripts/<case>/  │  │
│  └────────────────────────────────────────┘  │
│      │                                       │
│      │ OpenAI Realtime API                   │
└──────┼───────────────────────────────────────┘
       │
       ▼
   OpenAI Realtime API (gpt-4o-realtime-preview)
```

### 3.2 后端目录结构

```
backend/
  app/
    main.py                    # FastAPI 入口,挂载 WebSocket + REST
    config.py                  # 环境变量 (OPENAI_API_KEY 等)
    case_loader.py             # 加载 scripts/<case_id>/
    db/
      __init__.py
      models.py                # SQLAlchemy 模型 (Session, TranscriptEntry)
      session_db.py            # 持久化逻辑
    session/
      __init__.py
      session_manager.py       # 全局会话注册表 (key: session_id)
      npc_session.py           # 单 NPC 的 Realtime API 客户端
      audio_router.py          # 调解员音频 → 激活 NPC
      transcript_log.py        # 共享对话日志 (内存 + 持久化)
    orchestration/
      __init__.py
      round_tracker.py         # 回合状态机
      evaluator.py             # 评委 Agent (规则 + LLM)
      llm_judge.py             # LLM 兜底 (异步调用 gpt-4o-mini)
    api/
      __init__.py
      ws.py                    # /ws/<session_id> WebSocket 端点
      rest.py                  # /cases 列表、/sessions 创建/结束
  requirements.txt
  README.md
```

### 3.3 前端 (PWA) 目录结构

```
frontend/
  index.html                   # 主页面 (移动端 viewport)
  manifest.json                # PWA manifest (添加到主屏幕)
  service-worker.js            # 离线缓存
  app.js                       # 主应用逻辑
  components/
    speaker-tabs.js            # 大尺寸 Tab 切换 (消费者/经营者)
    transcript-panel.js        # 字幕区
    evaluator-sheet.js         # 底部抽屉式评委提示
    round-bar.js               # 顶部回合指示 + 手动推进
    ptt-button.js              # 按住说话按钮 (push-to-talk)
    case-selector.js           # 案例选择 (首页)
    mic-permission.js          # 麦克风权限申请
  styles.css                   # 移动端优先 CSS
  assets/
    icons/                     # PWA icons (192, 512)
```

### 3.4 剧本插件目录结构

```
scripts/
  case_art_closure/
    case.json                  # 案例元数据
    npcs/
      consumer.json            # 消费者人设
      operator.json            # 经营者人设
    rounds.json                # 8 回合定义
    cases.md                   # 案情梳理 (可选,前端展示)
    precedents.md              # 判例 (可选,供 system prompt 引用)
```

---

## 4. 剧本插件格式 (JSON Schema)

### 4.1 `case.json`

```json
{
  "case_id": "case_art_closure",
  "title": "艺术培训机构闭馆停业预付费退费纠纷案",
  "summary": "王女士在小画家艺术机构购买58节绘画课(13,590元),仅上4节课机构闭馆...",
  "difficulty": "intermediate",
  "estimated_minutes": 20,
  "tags": ["预付费", "教育培训", "一人公司", "格式条款"]
}
```

### 4.2 `npcs/consumer.json`

```json
{
  "id": "consumer",
  "name": "王女士",
  "display_name": "消费者 (王女士)",
  "voice": "alloy",
  "system_prompt": "你是王女士,40岁全职妈妈...(完整人设)\n\n【第一执行规则——硬性约束】未经调解员点名,你不得主动说话、搭话、反驳或补充。仅当调解员明确点名后,方可应答。",
  "max_response_words": 150,
  "initial_demand": "全额退12,652.76元,一次性支付",
  "bottom_line": "最低12,000元一次性退,爱画公司书面连带",
  "non_negotiables": ["不接受分期超过3个月", "不接受转课", "不接受低于10,000元"]
}
```

### 4.3 `rounds.json`

```json
{
  "rounds": [
    {
      "id": 1,
      "title": "开场导入与案情事实核查",
      "mediator_goal": "调解员开场声明,请双方确认身份与基本事实",
      "expected_actions": [
        "调解员开场 (身份、依据、原则)",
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
          "message": "提示: 应先做调解员开场声明,告知身份和调解依据"
        }
      ]
    }
  ]
}
```

---

## 5. 后端组件详细设计

### 5.1 NpcSession (单个 NPC 会话)

封装单个 NPC 的 OpenAI Realtime API WebSocket 连接。

**关键字段**:
- `npc_id`: consumer / operator
- `ws`: OpenAI Realtime API WebSocket 连接
- `system_prompt`: NPC 人设
- `voice`: 音色 (alloy / echo / shimmer 等)
- `is_active`: 当前是否被激活
- `current_audio_buffer`: 接收到的输入音频

**关键方法**:
- `connect()`: 建立 Realtime API 连接,设置 system prompt 和 voice
- `send_audio(pcm_bytes)`: 转发调解员音频
- `inject_context(summary: str)`: 注入共享对话摘要 (在每次发言前)
- `on_audio_response(callback)`: 注册音频响应回调
- `on_transcript(callback)`: 注册转写回调
- `close()`: 关闭会话

### 5.2 AudioRouter

**职责**: 决定调解员的音频流向哪个 NPC。

**状态**: `active_npc: str | None`

**关键方法**:
- `activate(npc_id)`: 切换激活 NPC
  - 停止向旧 NPC 发送音频
  - 开始向新 NPC 发送音频
  - 通知前端开始/停止播放对应 NPC 的音频流
- `feed_mediator_audio(pcm_bytes)`: 转发到 `active_npc` 的会话

### 5.3 TranscriptLog (内存 + SQLite 持久化)

**职责**: 维护三方发言的时序记录,作为:
- 前端字幕显示的数据源
- NPC 上下文注入的来源
- 训练后复盘查询的来源

**SQLite Schema**:
```sql
CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  user_id TEXT,
  started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMP,
  current_round INTEGER DEFAULT 1
);

CREATE TABLE transcript_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  role TEXT NOT NULL,           -- 'mediator' / 'consumer' / 'operator' / 'evaluator'
  text TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (session_id) REFERENCES sessions(session_id)
);

CREATE INDEX idx_transcript_session ON transcript_entries(session_id);
```

**关键方法**:
- `append(role, text, round)`: 追加一条记录 (内存 + SQLite)
- `get_summary_for_npc(npc_id)`: 提取该 NPC 未听过的对方/调解员发言 (摘要形式)
- `subscribe(callback)`: 前端订阅实时更新

### 5.4 RoundTracker

**职责**: 管理当前回合 (1-8) 和推进状态。

**关键字段**:
- `current_round: int` (1..8)
- `round_history: List[RoundState]`

**关键方法**:
- `advance()`: 推进到下一回合
- `rollback()`: 回到上一回合
- `update_with_transcript(role, text)`: 检查是否匹配当前回合的 completion_signals
- `notify_completion_candidate()`: 通知前端"本回合目标已达成,可推进"

**推进机制**:
- **手动推进 (主)**: 顶部 [下一回合→] 按钮,调解员自评完成时点
- **自动检测 (辅)**: 监听 NPC 转写,匹配 completion_signals,提示但不强制

### 5.5 EvaluatorAgent

**职责**: 监听调解员发言,触发规则提示。MVP 阶段不做自动评分,只生成会话记录 (供后续人工或脚本分析)。

**两阶段**:
1. **规则引擎 (快路径)**:
   - 按当前回合匹配 `rounds.json` 中 `evaluator_rules`
   - 命中即发送文字提示 (经 WebSocket 推到前端)
   - 同规则 30 秒内不重复触发
2. **LLM 兜底 (慢路径)**:
   - 每 5 条调解员发言后,异步调用 `gpt-4o-mini`
   - 输入: 当前回合 + 调解员最近 5 条发言 + 剧本期望动作
   - 输出: JSON `{ off_track: bool, hint: str }`
   - 若 `off_track=true`,发送 hint 到前端

**提示样式**:
```json
{
  "type": "evaluator_hint",
  "severity": "warn",            // info / warn / critical
  "message": "提示: 应先释明民法典563条再请经营者回应",
  "round": 2
}
```

### 5.6 WebSocket 协议

**前端 → 后端**:
```json
{ "type": "start_session", "case_id": "case_art_closure" }
{ "type": "activate_npc", "npc": "consumer" }
{ "type": "advance_round" }
{ "type": "rollback_round" }
{ "type": "end_session" }
```

**后端 → 前端**:
```json
{ "type": "session_started", "session_id": "...", "case": {...} }
{ "type": "npc_activated", "npc": "consumer" }
{ "type": "transcript", "role": "consumer", "text": "...", "round": 1 }
{ "type": "audio_chunk", "npc": "consumer", "data": "<base64 PCM>" }
{ "type": "evaluator_hint", "severity": "warn", "message": "...", "round": 2 }
{ "type": "round_changed", "round": 3, "title": "..." }
{ "type": "round_completion_candidate", "round": 1 }
{ "type": "session_ended", "transcript_url": "..." }
```

---

## 6. 前端 (移动端 PWA) UI 设计

### 6.1 主界面布局 (移动端单页)

```
┌──────────────────────────────────────┐
│ [≡] 艺术机构闭馆案    回合 2/8 [→]   │ ← 顶部 Bar (RoundBar)
├──────────────────────────────────────┤
│                                      │
│ [调解员] 调解员开场声明: ...           │
│ [调解员] 请消费者陈述诉求...           │ ← 字幕区 (TranscriptPanel)
│ [消费者] 我是王女士,2025年我...       │   滚动,可上滑回看
│ [调解员] 请经营者确认事实...           │
│ [经营者] 王女士说的基本事实...         │
│                                      │
│                                      │
├──────────────────────────────────────┤
│ ┌─────────┬─────────┐                │
│ │●消费者  │  经营者 │                │ ← 大尺寸 Tab 切换
│ └─────────┴─────────┘                │
├──────────────────────────────────────┤
│        ┌──────────┐                  │
│        │ 🎤 按住  │                  │ ← PTT 按钮 (按住说话)
│        │   说话   │                  │
│        └──────────┘                  │
├──────────────────────────────────────┤
│ ⚠ 评委提示: 应先释明民法典...         │ ← 底部抽屉 (可上滑)
│                              [×]      │
└──────────────────────────────────────┘
```

### 6.2 关键 UI 组件

1. **SpeakerTabs** (大尺寸 Tab):
   - 两 Tab 平分底部区域宽度
   - 当前激活 Tab 有高亮颜色 + 麦克风图标
   - 切换时整个 Tab 区域有颜色过渡动画 (200ms)
   - 切换瞬间显示 Toast "正在切换至消费者…"

2. **PTTButton** (Push-to-Talk 按钮):
   - 大尺寸圆形按钮 (直径 ≥ 80px),符合移动端触摸标准
   - 按住 (`touchstart`) → 开始录音,UI 变红 + 振动反馈
   - 松开 (`touchend`) → 停止录音,音频发送
   - 长按 60 秒自动停止 (避免忘记松手)
   - 替代方案: 自动 VAD (静音检测) 模式,可在设置切换

3. **TranscriptPanel**:
   - 自动滚动到最新
   - 三方用不同颜色 (调解员蓝、消费者绿、经营者橙、评委灰)
   - 每行带回合号小角标
   - 上滑暂停自动滚动,顶部出现 "↓ 回到底部" 浮动按钮

4. **EvaluatorSheet** (底部抽屉):
   - 默认收起 (只露出 24px 高度,显示最新提示标题)
   - 上滑展开看完整提示
   - 提示 5 秒后淡化背景 (仍可上滑看历史)

5. **RoundBar**:
   - 显示 "回合 X/8" + 当前回合标题
   - [←] [→] 两个按钮,分别回滚和推进当前回合
   - 回合变更时顶部短暂显示新回合标题 (1.5 秒)

6. **首页 (CaseSelector)**:
   - 列出所有可用案例 (从 /cases 加载)
   - 每个案例卡片显示标题、难度、预计时长、标签
   - 点击进入训练页

### 6.3 PWA 配置

**manifest.json** 关键字段:
- `name`: "调解员训练"
- `short_name`: "调解训练"
- `start_url`: "/"
- `display`: "standalone"
- `theme_color`: "#1e40af" (蓝)
- `background_color`: "#f3f4f6"
- `icons`: 192x192, 512x512

**service-worker.js** 职责:
- 缓存首屏资源 (HTML/CSS/JS/Icons)
- 网络优先 + 缓存兜底
- 不缓存 API/WebSocket 请求 (实时性要求高)

---

## 7. 数据流示例

### 7.1 启动训练 (回合 1)

```
[前端] 用户点击首页案例卡片
  → POST /sessions {case_id: "case_art_closure"}
[后端] SessionManager.create_session()
  → CaseLoader.load("case_art_closure")
  → 创建 SQLite session 记录
  → 实例化 NpcSession(consumer) + NpcSession(operator),建立 Realtime API 连接
  → RoundTracker.init(round=1)
  → EvaluatorAgent.init(rules=rounds[1].evaluator_rules)
  → 返回 session_id
[前端] 跳转训练页 /session.html?id=...
  → 建立 WebSocket /ws/<session_id>
  → 请求麦克风权限
```

### 7.2 切换到"请消费者发言"

```
[前端] 用户点击 [消费者] Tab
  → ws.send({type: "activate_npc", npc: "consumer"})
[后端] AudioRouter.activate("consumer")
  → 停止向 operator 转发音频
  → 开始向 consumer 转发音频
  → TranscriptLog.append({role: "mediator", text: "[指令]请消费者发言", round: 1})
  → NpcSession(consumer).inject_context(共享日志摘要)
  → ws.send({type: "npc_activated", npc: "consumer"})
[前端] Tab 高亮切换,显示 Toast "正在切换至消费者"
       WebRTC 切换数据流指向 consumer 会话
```

### 7.3 调解员说话 → NPC 回应

```
[前端] PTTButton.touchstart
  → startRecording(),MediaRecorder 开始
[前端] PTTButton.touchend
  → stopRecording(),audioChunks → WebRTC.send(audio)
[后端] NpcSession(consumer).send_audio(pcm)
  → OpenAI Realtime API 实时识别 + 生成
[OpenAI] 返回 audio chunks + 转写文本
[后端] NpcSession(consumer).on_audio_response
  → ws.send({type: "audio_chunk", npc: "consumer", data: "<base64>"})
  → 写入 SQLite
  → TranscriptLog.append({role: "consumer", text: "...", round: 1})
  → ws.send({type: "transcript", ...})
[前端] 字幕区新增 [消费者] 行,播放音频
[EvaluatorAgent] 持续监听 mediator 转写文本
  → 匹配回合 1 规则 → ws.send({type: "evaluator_hint", ...})
[前端] 底部抽屉滑入提示
```

---

## 8. 回合推进机制

### 8.1 推进方式

**手动推进 (主)**:
- 顶部 [→] 按钮,调解员自评当前回合完成时点击
- `RoundTracker.advance()` → 更新 SQLite `current_round` → 通知 EvaluatorAgent 切换规则

**自动检测 (辅)**:
- `RoundTracker` 监听 NPC 转写
- 匹配当前回合的 `completion_signals` 关键词 (如回合 1: "双方确认基本事实")
- 命中则前端顶部短暂显示气泡: *"本回合目标已达成,可推进"*
- 不强制,需调解员手动点 [→]

**回滚**:
- 顶部 [←上一回合] 按钮 (在 [→] 左侧,小尺寸)
- `RoundTracker.rollback()` → 状态回滚 + SQLite 更新

### 8.2 完成信号定义

每个回合在 `rounds.json` 中定义 `completion_signals: string[]`,匹配方式为"包含任一关键词"。

---

## 9. 错误处理

| 错误场景 | 处理策略 |
|---------|---------|
| OpenAI API 限流/超时 | 指数退避重试 3 次;失败则前端横幅 "NPC 服务暂时不可用",训练暂停 |
| WebRTC 连接断开 | 自动重连 (最多 3 次);失败提示"音频中断,请刷新" |
| 麦克风权限被拒 | 首次检测,引导用户授权;权限撤销降级为"文字输入模式" |
| NPC 抢话 | 物理隔离 (只有激活 NPC 的 mic 开启),架构层避免 |
| 评委规则触发过多 | 同一规则 30 秒内不重复;严重违规 > 一般提示优先级 |
| 案件加载失败 | 启动校验 JSON 格式,显示明确错误 (哪个字段缺失) |
| 回合推进卡住 | 检测到 60 秒无活动 + 无匹配信号,提示"请手动推进或切换发言对象" |
| 移动端锁屏 | Page Visibility API 检测,锁屏时主动关闭 PTT 录音;恢复时提示"录音已中断" |
| WebSocket 断开 | 自动重连 (指数退避),重连后恢复 TranscriptLog 状态 |

---

## 10. 测试策略

### 10.1 单元测试 (pytest)

- `case_loader.py`: JSON 解析、字段校验、缺失字段错误
- `round_tracker.py`: 状态机正确性 (advance / rollback / completion 检测)
- `evaluator.py`: 规则匹配、去重 (30 秒冷却)
- `transcript_log.py`: append/get_summary 逻辑
- `audio_router.py`: activate 状态切换

### 10.2 集成测试

- Mock OpenAI Realtime API (注入预录制音频 + 预设响应)
- 端到端测试: 加载剧本 → 启动会话 → 切换 NPC → 推进回合 → 评委提示触发
- 验证 SQLite 持久化: 启动 → 操作 → 关闭 → 重启恢复

### 10.3 手动测试

- 完整跑 8 回合,验证 NPC 人设一致性、声音延迟、评委提示质量
- 移动设备实测 (iOS Safari、Android Chrome) — PWA 安装、麦克风权限、横竖屏

### 10.4 离线录制模式 (开发辅助)

- 支持"录制模式": 调解员输入预录制音频 (WAV 文件),系统按时间戳注入
- 用于回归测试 + 演示录制

---

## 11. 部署与运行

### 11.1 本地开发

```bash
# 后端
cd backend
pip install -r requirements.txt
export OPENAI_API_KEY=sk-...
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# 前端 (简单 http server)
cd frontend
python -m http.server 5173
# 浏览器打开 http://localhost:5173
```

### 11.2 生产部署 (MVP)

- 后端: Railway / Fly.io (单实例 + 持久化卷)
- 前端: Vercel / Netlify (静态托管 + HTTPS)
- 数据库: 同主机 SQLite 文件 (MVP);后续可迁 Postgres
- 域名: HTTPS 必须 (WebRTC + 麦克风权限要求)

---

## 12. 范围外 (Non-Goals)

- ❌ 多用户同时训练 (协作模式)
- ❌ 训练评分报告自动生成 (后续迭代)
- ❌ 自定义剧本上传 (UI) — 后续版本
- ❌ 视频/摄像头输入
- ❌ 多语言 (仅中文)

---

## 13. 风险与缓解

| 风险 | 影响 | 缓解措施 |
|-----|------|---------|
| OpenAI Realtime API 成本高 | 单次训练 ≈ $0.5-2 | 提供"低成本模式" (用 gpt-4o-mini + TTS 替代) |
| 中文语音识别准确率 | NPC 可能误识别调解员人名/术语 | 在 system prompt 中明确强调人名和术语 |
| 多 NPC session 切换延迟 | 用户体验割裂 | 前端 PTT 缓冲 + 后端预热下一 NPC 的 mic |
| 评委 LLM 误判 | 提示过多干扰训练 | 规则为主 LLM 为辅;提示前加冷却时间 |
| 移动端后台被杀 | WebRTC 断开 | 检测 visibilitychange,主动关闭 PTT |
| iOS Safari 麦克风权限 | 严格限制 | 首次进入强制引导用户点击授权 |

---

## 14. 实施路线图

### Phase 1: 产品原型 (HTML 静态)
- 移动端 UI 设计稿 (本设计文档基础)
- 静态 HTML + CSS,可点击切换 Tab 和抽屉
- 不接 OpenAI API,纯前端演示

### Phase 2: 后端 MVP
- FastAPI + SQLite + Case Loader
- NpcSession (OpenAI Realtime API 客户端)
- WebSocket 控制事件 + 字幕

### Phase 3: 前端 PWA 集成
- WebRTC 接入
- PTT 按钮 + 麦克风权限
- Service Worker 离线缓存

### Phase 4: 评委 Agent + 回合推进
- 规则引擎
- LLM 兜底
- 手动推进 UI

### Phase 5: 第二个剧本 + 训练记录导出
- 加载另一个调解案 (如装修纠纷)
- 训练后导出对话日志 JSON (供人工复盘,不生成自动评分报告)

---

## 附录 A: 剧本示例 — 艺术机构闭馆案

**NPC 配置**:
- `consumer.json`: 王女士 (40 岁全职妈妈,底价 12,000,要求一次性)
- `operator.json`: 培训机构负责人 (最高接受 10,000,经释法可松到 12,000)

**回合配置** (8 回合,完整 rounds.json 见 `scripts/case_art_closure/rounds.json`):
1. 开场导入与案情事实核查
2. 法律关系梳理与权利义务确认
3. 退费金额争议与证据质证
4. 单方沟通——消费者单独沟通
5. 单方沟通——经营者单独沟通
6. 公开集中调解——引入司法判例
7. 僵持破冰——引入行政处罚案例
8. 最终协商与处置闭环

---

**文档结束**。请审阅本文档,确认后进入实施阶段 (优先做 Phase 1: HTML 静态原型)。