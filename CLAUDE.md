# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

调解员训练应用 v2 —— 移动端 PWA,通过与 2 个 AI NPC(消费者 / 经营者)实时语音角色扮演,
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
# 后端(56 个)—— 同样需要 CWD/venv
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q

# 单个测试
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_case_loader.py::test_name -v

# 前端(54 个,node 原生 test runner,无依赖)
node --test "frontend/js/**/*.test.mjs"
```

**前端测试不能传目录。** `node --test frontend/js/components` 在本机 Node 24 上会把目录
当成 CJS 入口解析，报 `Cannot find module .../components` —— 必须用 glob（如上）或显式
文件路径。传目录会得到"看起来像测试失败、实际是路径解析失败"的误导性结果。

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

一次训练 = 1 个 `Session`,内含 **2 个 `NpcSession`**,每个 `NpcSession` 持有**独立的
`AliyunClient`(独立的上游 WebSocket 连接)**。这是整个系统的核心结构,理解它才能理解其他一切。

```
POST /api/sessions            → SessionManager.create() → 为全部 2 个 NPC 建立上游连接
    ↓ session_id
前端 session.html?session_id=...
    ↓ ws://.../ws/{session_id}
main.py ws_endpoint → ActiveSession(装配 router / tracker / evaluator / log)
    ↓ activate_npc
AudioRouter.set_active() → 旧 NPC 置为非激活(不打断) + 注入共享上下文摘要 + 激活新 NPC
    ↓ audio_chunk (base64 PCM 16k，连续上传，无需按任何键)
AudioRouter.feed_mediator_audio() → 只有 active NPC 收得到
    ↑ audio_chunk (PCM 24k) / transcript / transcript_delta / npc_response_done
后端过滤 → 前端分标签渲染 + 播放
```

**`POST /api/sessions` 会立刻向阿里云建立 2 条 WebSocket 连接**(`session_manager.create`
里对 `case_config.npcs` 逐个 `await npc.start()`,不是懒加载)。所以创建会话本身就是有成本的操作,
不是"空准备"。闲置约 180 秒后阿里云会主动断开(`session timeout`),而**后端没有任何重连逻辑** ——
建好会话后放置超过 3 分钟再开口,NPC 会静默失联。

### 关键不变量

**同一时刻只有一个 NPC 接收调解员音频。** `AudioRouter` 靠 `NpcSession.is_active` +
`feed_audio()` 里的 `if not self.is_active: return` 做物理隔离。切换时:

1. 旧 NPC 只置 `is_active = False` —— **刻意不调 `cancel_response()`**,让它把当前这句说完
   (它的文本会落到自己的标签里计未读)
2. 新 NPC 激活,注入 `TranscriptLog.get_summary_for_npc()`(排除该 NPC 自己的发言,让新 NPC
   知道刚才别人说了什么)
3. 前端收到 `npc_stop_audio` → `setMuted(true)` → 收到 `npc_activated` 才 `setMuted(false)`

`main.py` 的 `activate_npc` 分支**无条件**下发这一对消息(不受 `set_active` 内部逻辑影响),
所以前端不会卡在静音状态 —— 而 `AudioPlayer.playAudio()` 在静音时是直接丢弃音频的,漏发
`npc_activated` 会让 NPC 永久失声。

切换瞬间的**尾巴音频**由 `ActiveSession._frontend_active_npc` 过滤(`_on_npc_audio` 丢弃非激活
NPC 的 `audio_chunk`);前端 `training.js` 也拿 `msg.npc !== state.active` 兜了一层。
**但整段 `transcript` 与 `transcript_delta` 不再按激活状态过滤** —— 未读角标与标签预览需要它们,
前端只把当前标签的那份渲染到屏幕上。

### turn_detection 与半双工门控

`consumer` / `operator` 的 `turn_detection` 决定阿里云是否自动判停。映射逻辑在
`aliyun_client.py:85-95`:

| 值 | 下发的对象 |
|---|---|
| `"server_vad"` | `{"type":"server_vad","threshold":0.5,"silence_duration_ms":800}` |
| `"smart_turn"` | `{"type":"smart_turn"}` |
| `"manual"` / `"null"` / `None` / `""` | `None`(关闭自动检测) |
| 其他 | 原样透传 `{"type": td}` |

`NpcConfig.turn_detection` 与 `AliyunClient.__init__` 的默认值都是 `"server_vad"` ——
也就是说**只在剧本里显式写了 `"manual"` 才会关掉自动判停**。

> ⚠️ **PTT 链路已在 v2 改造中完全删除**(`ptt_release`、`AliyunClient.commit_and_respond()`、
> 前端按住说话都没了)。于是剧本里的 `turn_detection` 变成**硬依赖**:配 `"server_vad"`
> 才能靠阿里云的自动判停驱动响应;配 `"manual"`(映射为 `None`)则既没有自动检测、也没有显式
> `commit + response.create`,NPC **完全不会响应**,表现为「说完话对方一直不回」。
> **当前 `scripts/case_art_closure/` 两个 NPC 都显式写着 `"manual"`,即处于这个坏状态**,
> 必须切到 `"server_vad"`(见计划 Task 3)。在这里改动落地前,训练页端到端是不可用的。

**半双工门控**(前端 `training.js` 的 `updateGate()`)取代了 PTT 的角色:
`npc_response_started` → `npc_response_done`,**再加**播放队列排空,之后还要等 500ms 余音,
才恢复上传。期间 `capture.setPaused(true)` 直接丢弃工作线程送来的音频并清空残余缓冲。
这条是防"NPC 听见自己"的主防线,AEC 只是兜底。

### 音频格式与采集

| 环节 | 格式 |
|---|---|
| 麦克风 → 后端 | PCM 16kHz / 16bit / 单声道 |
| Qwen → 后端 → 浏览器 | PCM 24kHz / 16bit / 单声道 |

浏览器侧是**连续采集**:`AudioWorklet`(`pcm-capture-processor`,`audio-worklet-processor.js`)
每 128 帧 post 一次 `{type:"pcm", pcm}`,主线程重采样到 16k 后**聚合成 40ms 一块**
(640 样本 = 1280 字节)再上传 —— 不聚合的话约 375 msg/s,聚合后约 25 msg/s。
`AudioCapture` 还 post `{type:"init", sampleRate}` 与 `{type:"diag", frames, rms}`(每 100 帧)。

Worklet 的图必须接到某个终点,否则部分浏览器会跳过 `process()`,但**绝不能接 `destination`**
(麦克风→扬声器反馈),所以走一个 `gain=0` 的 silent sink。

**硬约束:`AudioContext` 必须在用户手势的同步段里创建 + `resume()`。** 一旦先 `await
getUserMedia` 再 `resume()`,手势上下文已失效,`resume()` 静默失败、context 停在 `suspended`,
`process()` 永不触发 —— 表现是"麦克风一个字节都传不出来"。所以训练页开场有一次性的
「开始谈话」蒙层,它存在的唯一理由就是这个手势;对话过程本身零操作。
采集与播放用两个独立 `AudioContext`(采集用设备原生采样率,播放固定 24kHz),播放按
`_nextPlayTime` 串行调度避免叠音。

### 回合推进

`RoundTracker` 按 `rounds.json` 的 `completion_signals` 做**子串匹配**,命中即 `advance()`。
只在 NPC(consumer/operator)的 `transcript` 上检查,不看调解员发言。回合状态纯后端,UI 不显示。

### 剧本插件

`scripts/<case_id>/` 下一个目录一个剧本,由 `CaseLoader` 加载:
`case.json`(元信息)+ `npcs/{consumer,operator}.json`(见 `case_loader.py` 的
`REQUIRED_NPCS`,**必须齐全**,否则 `CaseLoadError`)+ `rounds.json`。
新增剧本只需建目录 + 重启后端,`list_all()` 会自动发现。

`EvaluatorRule` / `evaluator_rules` 字段仍在 `case_loader.py` 里解析,但**没有任何消费方** ——
评委角色已从 NPC 列表移除,`EvaluatorAgent` 虽被构造却从不被调用(见「已知缺口」)。

NPC JSON 里 `system_prompt` 会作为 Qwen 的 `instructions` 字段下发 —— 注意 Qwen-Audio Realtime 的
人设字段名是 `instructions` **不是** `system_prompt`,写错会被服务端静默忽略,NPC 直接没有人设。

### 持久化

SQLite,无 ORM,每次操作新建连接(`db.py`),`PRAGMA journal_mode=WAL`。
transcript 在 `TranscriptLog.append()` 时**实时双写**(内存 + SQLite),不是结束时批量落库。
`end_session` 只把 `sessions` 行标记 `status='ended'`;`/api/history` 只返回
`ended_at IS NOT NULL` 的行 —— 所以**中途关掉页面不走 `end_session` 的会话不会出现在历史里**。

## 前端约定

- 无构建步骤:ES module 直接 `<script type="module">`,改完刷新即可。
- 训练页用 `document.body.classList.add("training-active")` 锁死整页滚动,只有 `.chat__list`
  内部滚动 —— 手机浏览器用 `100vh` 会把底部状态条挤出屏幕,必须用 `dvh` + 内部滚动
  (`.training-app` 是 flex 列,`.chat-area { flex:1; min-height:0 }`)。
- **气泡按「对话对象」分库,不按说话人。** 一个标签 = 一段与某个 NPC 的对话(pocket),
  消息自带说话人决定样式。按说话人分库会让调解员的话既不属于 consumer 也不属于 operator,
  **永远渲染不出来**(这个 bug 真实发生过,见 `frontend/js/components/chat-bubbles.js` 的注释)。
- 落气泡的 pocket 取消息自带的 `msg.npc` 字段,**不用 `state.active`** —— 说完立刻切标签时,
  那句转写可能在切换之后才到达,用 `state.active` 会把它放进错误的对话对象里。
- Service Worker 网络优先,`/api/` 与 ws 请求不缓存;缓存版本号在 `service-worker.js` 的
  `CACHE_VERSION`,改动前端资源后需要**手动提升版本号**,否则用户拿到旧缓存。
- **静态资源由 `main.py` 的 HTTP 中间件统一发 `Cache-Control: no-cache`**(非 `/api/` 路径)。
  `FileResponse` / `StaticFiles` 默认只发 `etag` + `last-modified`,浏览器会按启发式新鲜度
  复用旧副本、**连请求都不发** —— 表现为「导航拿到新 HTML,子资源还是旧的 JS/CSS」,
  也就是"改完刷新还是旧界面"。不要把这个头删掉;想省掉这次中间件开销,得先确认
  部署时另有版本化文件名(本项目没有构建步骤,没有)。
- 全局有 `[hidden] { display: none !important }` 兜底(theme.css)。CSS 的 `display` 规则会盖过
  `hidden` 属性的默认样式,所以 `display: flex/grid` 的元素被置 `hidden` 后不会真的隐藏 ——
  组件自己的 `.chat-empty` / `.modal-overlay` 都靠这条兜住。
- 前端测试用 `frontend/js/test-helpers/dom.mjs` 里的极简假 DOM,**不支持布局**。
  所以「容器没剩余空间导致 `margin:auto` 失效」这类问题单测看不出来。
- `.claude/`、`.mcp.json`、`node_modules/` 均为本地开发用,不入库、不参与部署。

## 已知缺口

- **评委角色的残留代码尚未清干净。** 评委已从 NPC 列表移除,`EvaluatorAgent` 类本身也已删除
  (`main.py` 不再构造它、`ActiveSession` 不再持有 `ctx.evaluator`),前端组件、`evaluator_hint`
  监听、历史页的角色标签都已删。但 `case_loader.py` 仍在解析 `evaluator_rules` 与 `EvaluatorRule`
  ——**没有任何消费方**。不影响运行,但读代码时容易误判成"评委还在工作"。
- **`turn_detection` 配错会让 NPC 完全不响应。** PTT 删除后唯一能触发响应的是阿里云的自动判停,
  所以剧本必须配 `"server_vad"`;`"manual"`(→ `None`)等于两边都没有 —— NPC 不回应,且调解员的
  转写也不会出现(音频缓冲从未被提交),整页看起来就是坏的。两个 NPC 现已切到 `server_vad`。
  另有 `"smart_turn"` 分支(映射为 `{"type":"smart_turn"}`),语义不同,本用例未验证过。
- **调解员转写的流式回显**:`conversation.item.input_audio_transcription.delta` 已由官方协议文档
  确认会下发(见 `docs/reference/asr-delta-verification.md`),真机抽验仍建议做一次。
  若实际不下发,底部 ASR 回显退化为「整段一次性出现」,功能不坏、**不需要改代码**。
- 仓库里有自签证书生成脚本、CORS 也放行了 `:8443`,但**没有 HTTPS 启动入口**;
  手机端 `getUserMedia` 需要安全上下文,目前得自己带 `--ssl-keyfile/--ssl-certfile` 起 uvicorn。
  非安全上下文下 `training.js` 会直接显示「麦克风不可用」并说明原因,不再抛英文 TypeError。
- 阿里云连接断开后无重连:`AliyunClient._recv_loop` 收到 `ConnectionClosed` 只是 `break` 并打 warning,
  `is_active` 状态不回滚,后续音频静默丢失。
- **训练页(`js/pages/training.js`)没有自动化测试** —— 它是页面级模块,`init()` 在导入时就跑,
  需要一整套 DOM/AudioContext/WebSocket 打桩才能测。目前靠 `scripts/qa_manual.md` 的手工清单兜。
  改动它时请至少手工过一遍第 2/4/5 节。
- 后端会下发一个前端未注册的 `pong`(应答早前的心跳设计)。前端 `_dispatch` 对未注册类型静默忽略,
  所以无影响,但读协议时容易以为漏了 handler。
