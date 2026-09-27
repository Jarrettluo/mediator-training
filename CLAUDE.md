# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

调解员训练应用 v2 —— 移动端 PWA,通过与 3 个 AI NPC(消费者 / 经营者 / 评委)实时语音角色扮演,
训练消费纠纷调解技能。实时语音走阿里云 Qwen-Audio Realtime,后端 FastAPI,前端纯静态 JS(无构建步骤)。

`mediation-training/` 和 `frontend/prototype/` 是 v1 旧原型,已冻结不再迭代(见 `.gitignore`)。

## 常用命令

### 启动后端(关键:CWD 与 PYTHONPATH 都不能少)

```bash
cd "C:/Project/python/消费者调解/backend"
PYTHONPATH="C:/Project/python/消费者调解" ../.venv/Scripts/python.exe \
  -m uvicorn main:app --host 0.0.0.0 --port 8000
```

两个约束缺一不可,否则启动即失败:

- **CWD 必须是 `backend/`** —— `config.py` 的 `env_file=".env"` 和默认 `sqlite_path="./data/mediation.db"`
  都是相对 CWD 解析的。从项目根启动会报 `pydantic ValidationError: dashscope_api_key Field required`。
- **PYTHONPATH 必须是项目根** —— 所有模块用 `from backend.xxx import` 的包式导入。
  漏了会报 `ModuleNotFoundError: No module named 'backend'`。

前端由同一个 uvicorn 进程提供(`main.py` 末尾挂载),访问 `http://localhost:8000/` 即可。

### 测试

```bash
# 后端(59 个)—— 同样需要 CWD/venv
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q

# 单个测试
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_evaluator.py::test_name -v

# 前端(3 个,node 原生 test runner,无依赖)
node --test frontend/js/components/transcript-panel.test.mjs
```

`backend/tests/conftest.py` 会注入 mock 的 `DASHSCOPE_API_KEY` / `ALI_WS_URL`,
所以测试不需要真实 Key,也不会真的连阿里云。

### 其他脚本

```bash
python scripts/gen_pwa_icons.py      # 生成 PWA 图标(gitignored)
python scripts/gen_https_cert.py     # 生成局域网自签证书 → backend/certs/
```

### 释放被占用的 8000 端口(Windows)

```bash
netstat -ano | grep ":8000 " | grep LISTENING     # 取 PID
"C:/Windows/System32/taskkill.exe" //F //PID <pid>  # Git Bash 下必须用 // 转义
```

## 架构

### 会话装配与数据流

一次训练 = 1 个 `Session`,内含 **3 个 `NpcSession`**,每个 `NpcSession` 持有**独立的
`AliyunClient`(独立的上游 WebSocket 连接)**。这是整个系统的核心结构,理解它才能理解其他一切。

```
POST /api/sessions            → SessionManager.create() → 为全部 3 个 NPC 建立上游连接
    ↓ session_id
前端 session.html?session_id=...
    ↓ ws://.../ws/{session_id}
main.py ws_endpoint → ActiveSession(装配 router / tracker / evaluator / log)
    ↓ activate_npc
AudioRouter.set_active() → 取消旧 NPC 响应 + 注入共享上下文摘要 + 触发新 NPC 响应
    ↓ audio_chunk (base64 PCM 16k)
AudioRouter.feed_mediator_audio() → 只有 active NPC 收得到
    ↓ ptt_release
AliyunClient.commit_and_respond() → commit + response.create
    ↑ audio_chunk (PCM 24k) / transcript / transcript_delta
后端过滤 → 前端播放 + 字幕
```

**`POST /api/sessions` 会立刻向阿里云建立 3 条 WebSocket 连接**(`session_manager.create`
里对 `case_config.npcs` 逐个 `await npc.start()`,不是懒加载)。所以创建会话本身就是有成本的操作,
不是"空准备"。闲置约 180 秒后阿里云会主动断开(`session timeout`),而**后端没有任何重连逻辑** ——
建好会话后放置超过 3 分钟再开口,NPC 会静默失联。

### 关键不变量

**同一时刻只有一个 NPC 接收调解员音频。** `AudioRouter` 靠 `NpcSession.is_active` +
`feed_audio()` 里的 `if not self.is_active: return` 做物理隔离。切换时:

1. 旧 NPC `cancel_response()`(避免语音继续 stream 叠加)
2. 新 NPC 激活,注入 `TranscriptLog.get_summary_for_npc()`(排除该 NPC 自己的发言,让新 NPC
   知道刚才别人说了什么)
3. 前端收到 `npc_stop_audio` → `setMuted(true)` → 收到 `npc_activated` 才 `setMuted(false)`

切换瞬间的**尾巴音频/字幕**由 `ActiveSession._frontend_active_npc` 和 `_suppressed_npcs` 两层过滤:
前者丢弃非激活 NPC 的 `audio_chunk`/`transcript_delta`,后者在 `response.created` 到达前
丢弃被取消 NPC 的整段字幕(避免已冻结的字被覆盖)。

### turn_detection 与 PTT

`consumer` / `operator` 配 `turn_detection: "manual"`(映射为 `null`),即**关闭阿里云的自动轮次检测**,
改由前端按住说话驱动;`evaluator` 配 `"null"` + `always_silent: true`,只做静默评委,不发声。
映射逻辑在 `aliyun_client.py:85-95`。

手动模式下 NPC 不会自动响应,必须显式 `input_audio_buffer.commit` + `response.create`
(见 `commit_and_respond()`),由前端的 `ptt_release` 触发。

**时序硬约束:前端必须先 `await audio.stopRecording()` 再发 `ptt_release`。**
`stopRecording()` 返回的 Promise 在 PCM 解码完成、`onAudioChunk` 已触发后才 resolve。
顺序反了后端会先收到 `ptt_release` 再收到 `audio_chunk`,提交空音频 → NPC 立即结束 turn 不响应。

### 音频格式

| 环节 | 格式 |
|---|---|
| 麦克风 → 后端 | PCM 16kHz / 16bit / 单声道 |
| Qwen → 后端 → 浏览器 | PCM 24kHz / 16bit / 单声道 |

浏览器侧用 `MediaRecorder` 整段录音 → `decodeAudioData` → `downsampleTo16k()` → `floatToPCM16()`。
采集与播放用两个独立 `AudioContext`(采集用设备原生采样率,播放固定 24kHz),播放按
`_nextPlayTime` 串行调度避免叠音。

### 回合推进

`RoundTracker` 按 `rounds.json` 的 `completion_signals` 做**子串匹配**,命中即 `advance()`。
只在 NPC(consumer/operator)的 `transcript` 上检查,不看调解员发言。回合状态纯后端,UI 不显示。

### 剧本插件

`scripts/<case_id>/` 下一个目录一个剧本,由 `CaseLoader` 加载:
`case.json`(元信息)+ `npcs/{consumer,operator,evaluator}.json`(三者**必须齐全**,否则 `CaseLoadError`)
+ `rounds.json`。新增剧本只需建目录 + 重启后端,`list_all()` 会自动发现。

NPC JSON 里 `system_prompt` 会作为 Qwen 的 `instructions` 字段下发 —— 注意 Qwen-Audio Realtime 的
人设字段名是 `instructions` **不是** `system_prompt`,写错会被服务端静默忽略,NPC 直接没有人设。

### 持久化

SQLite,无 ORM,每次操作新建连接(`db.py`),`PRAGMA journal_mode=WAL`。
transcript 在 `TranscriptLog.append()` 时**实时双写**(内存 + SQLite),不是结束时批量落库。
`end_session` 只把 `sessions` 行标记 `status='ended'`;`/api/history` 只返回
`ended_at IS NOT NULL` 的行 —— 所以**中途关掉页面不走 `end_session` 的会话不会出现在历史里**。

## 前端约定

- 无构建步骤:ES module 直接 `<script type="module">`,改完刷新即可。
- 训练页用 `document.body.classList.add("training-active")` 锁死整页滚动,只有 `.training-main`
  内部滚动 —— 手机浏览器用 `100vh` 会把"按住说话"按钮挤出屏幕,必须用 `dvh` + 内部滚动。
- Service Worker 网络优先,`/api/` 与 ws 请求不缓存;缓存版本号在 `service-worker.js` 的
  `CACHE_VERSION`,改动前端资源后需要**手动提升版本号**,否则用户拿到旧缓存。
- `.claude/`、`.mcp.json`、`node_modules/` 均为本地开发用,不入库、不参与部署。

## 已知缺口

- **评委提示(`evaluator_hint`)整条链路是断的。** `EvaluatorAgent` 在 `main.py:285` 被构造并挂到
  `ctx.evaluator`,但 `on_mediator_utterance()` **从未被调用**,后端从不发送 `evaluator_hint` 消息。
  前端 `training.js:225` 监听了它、`history-detail.js:14` 会渲染它 —— 两端都接好了,中间缺一环。
  `test_evaluator.py` 单测是过的,所以能正确验证规则求值逻辑,但不覆盖这处未接线。
- 仓库里有自签证书生成脚本、CORS 也放行了 `:8443`,但**没有 HTTPS 启动入口**;
  手机端 `getUserMedia` 需要安全上下文,目前得自己带 `--ssl-keyfile/--ssl-certfile` 起 uvicorn。
- `README.md` 说测试是 "54 passed",实际为 **59**。
- 阿里云连接断开后无重连:`AliyunClient._recv_loop` 收到 `ConnectionClosed` 只是 `break` 并打 warning,
  `is_active` 状态不回滚,后续音频静默丢失。
