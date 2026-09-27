# 对话界面重设计 — 设计文档

日期: 2026-09-27
状态: 已确认,待转实施计划
前置文档: `改进意见/新版的项目建议.md`(PRD + 技术方案)、`改进意见/2026年9月27日-新版本的对话界面.html`(视觉原型)

## 1. 背景

v2 交付给真实用户试用后,反馈「不好用」。归纳为两点:

1. **文字展示形式不对** —— 现在是滚动字幕面板,所有角色混在一条流里,看不出谁在跟谁说话。
2. **「按住说话」是反直觉的设定** —— 用户预期是「切到谁就直接跟谁说」,而不是每次发言前先按一下按钮。

本文档记录针对这两点的重设计,以及由此牵动的音频层与后端调整。

## 2. 决策记录

设计前的五个岔路口,均已确认:

| # | 决策 | 选择 | 理由 |
|---|---|---|---|
| 1 | 传输方案 | **保留现有 WebSocket 架构** | 现有 WS + 服务端路由已解决音频隔离,且是硬保证(`NpcSession.feed_audio` 的 `is_active` 门控)并有测试覆盖。PRD 提议的 WebRTC + `replaceTrack` 方案是重写,且 PRD 自己标注「待验证」。 |
| 2 | 切换时上下文 | **保留现有共享机制** | `AudioRouter.set_active()` 调 `get_summary_for_npc()` 把对方说过的话注入新 NPC,让 NPC 一开口就知道刚才发生了什么。完全隔离会导致切过去后 NPC 反问已说过的信息,这正是「不好用」的成因之一。 |
| 3 | 切换行为 | **不打断,让 NPC 说完** | 旧 NPC 把当前这句说完,文本落到自己的标签并计未读(音频丢弃)。这是未读角标能成立的前提,也更接近真实调解。 |
| 4 | 说话权 | **自动对讲机(半双工)** | NPC 说话期间不上传麦克风,说完自动恢复,全程零操作。彻底避开回声自激与 Aliyun VAD 误判。 |
| 5 | 评委角色 | **本期去掉** | 新原型只有 2 个标签。收益:会话从 3 条阿里云连接降到 2 条,且该提示链路本来就从未接线(见 `CLAUDE.md` 已知缺口)。 |

### 与 PRD 的差异(需知悉)

PRD 第二节要求 WebRTC + `replaceTrack` + `GainNode` 门控,并自列「验证点 2:待验证」。**本设计不采纳该方案**,理由见决策 1。PRD 第十节第 6 条「API Key 不硬编码在前端,需通过后端代理」与第二节的前端直连 WebRTC 自相矛盾,现有 WS 架构同时满足后者。

PRD 第三节 3.1「消费者和经营者之间不能直接对话/不共享任何对话历史」**不采纳**,理由见决策 2。

PRD 第五节列出的四个验证点中,验证点 1、2(双 WebRTC 稳定性、`replaceTrack(null)` 有效性)随 WebRTC 方案一并作废;验证点 3(ASR 转写事件结构)现有代码已按 `conversation.item.input_audio_transcription.delta/.completed` 处理,但**未确认真实服务端是否会下发 delta**(见 `aliyun_client.py:232-234` 注释),该事件是底部 ASR 回显的前置,列入 7.1 一并验证;验证点 4(回声消除)在本设计下由半双工门控解决,另需真机确认。

## 3. 架构

### 3.1 保持不变

- 传输:后端 WebSocket 代理,API Key 不出前端。
- 音频隔离:`AudioRouter` + `NpcSession.is_active`,`feed_audio()` 里 `if not self.is_active: return`。
- 上下文共享:切换时 `get_summary_for_npc()` 注入。
- 持久化:`TranscriptLog` 实时双写 SQLite,`/api/history` 读取。
- `RoundTracker` 回合推进(按 `completion_signals` 子串匹配),回合号仍写入历史。
- 剧本插件格式与目录结构。

### 3.2 变更概览

```
冲突点                    现状                      改后
─────────────────────────────────────────────────────────────
音频采集         MediaRecorder(PTT 整段)    AudioWorklet(连续流)
轮次检测         turn_detection: manual      turn_detection: server_vad
切换行为         打断 + 抑制字幕             不打断,字幕放行,音频丢弃
NPC 数量         3(含静默评委)              2
对话展示         字幕面板(混合流)            分标签 + 气泡
发言方式         PTT 按钮                    自动对讲机
```

### 3.3 数据流(改后)

```
调解员开口
    ↓ 麦克风连续采集(AudioWorklet, 128 帧/次)
    ↓ 主线程聚合到 ~40ms + 重采样 16k + PCM16 + base64
    ↓ [半双工门控: NPC 播放期间不上传]
ws: audio_chunk
    ↓
AudioRouter → 仅 active NPC 的 AliyunClient
    ↓ Aliyun server_vad 自动判停
NPC 回应
    ↓ audio_chunk (PCM 24k)  ──→ 仅 active NPC 的音频下发给前端播放
    ↓ transcript / transcript_delta ──→ 全部 NPC 都下发,前端按 role 分流
                                          ├─ 属于当前标签 → 渲染气泡
                                          └─ 属于另一标签 → 未读++ + 更新预览
```

## 4. 音频层设计(最高风险)

### 4.1 为什么这是风险点

`frontend/audio-worklet-processor.js` **已存在且实现完整**,包含了此前踩坑的全部修正:

- `outputs` 必须写静音,否则图断在 worklet 后,部分浏览器不再调用 `process()`;
- `Float32Array` 必须 `copy` 后再 `postMessage`,transferable 会断源数据;
- 自带 `init` / `diag` 自检上报。

但 `frontend/js/audio.js:8` 的注释记载它曾「在某些浏览器环境下不被调用」,随后改走 MediaRecorder。**该 worklet 从未被端到端验证过**。去掉 PTT 必须恢复连续采集,因此这是整个改动的可行性前提。

### 4.2 采集

- `AudioWorkletNode` 加载 `audio-worklet-processor.js`(现由 `main.py:423` 以 `application/javascript` 正确 MIME 提供,且同源)。
- 保留 `numberOfOutputs: 1` + 写入静音 + silent sink(不可接 `destination`,否则麦克风→扬声器反馈)。
- 主线程收到 Float32 后:重采样到 16kHz → PCM16 → base64。

### 4.3 发送聚合(必须)

worklet 每 128 帧触发一次。48kHz 下为 `128/48000 ≈ 2.7ms`,即约 **375 条消息/秒**,直接发送会打爆 WebSocket。

**方案**:主线程缓冲累积到 **~40ms**(16kHz 下 640 样本 = 1280 字节 PCM16 → base64 约 1707 字节)再发一条,降至约 25 条/秒。

### 4.4 半双工门控

「NPC 正在说话」的定义:`response.created`(或首块音频) → `response.done` **且** 播放队列排空。

此区间内**不上传**麦克风音频;区间结束后自动恢复。复用 `audio.js` 现有 `_lastPlaybackEndAt` / 余音抑制窗口的思路,由「PTT 松手后抑制」改为「播放状态驱动」。

`turn_detection` 由 `manual` 改为 `server_vad`(`aliyun_client.py:85-95` 的映射逻辑不变,该分支把 `server_vad` 映射为 `{"type":"server_vad","threshold":0.5,"silence_duration_ms":800}`)。

**待真机调参**:`silence_duration_ms: 800` 是否合适需实测——过短会把思考中的停顿判为说完,过长则响应迟钝。

### 4.5 兜底

`getUserMedia` 继续请求 `echoCancellation: true` / `noiseSuppression: true`。半双工门控是主防线,AEC 是兜底。

## 5. 后端设计

### 5.1 NPC 数量 3 → 2

- `case_loader.py` 的 `REQUIRED_NPCS` 由 `["consumer","operator","evaluator"]` 改为 `["consumer","operator"]`。
- `session_manager.create()` 随之只建 2 条阿里云连接。
- 删除 `scripts/case_art_closure/npcs/evaluator.json`,避免留下会被误认为仍生效的配置。
  `case.json` 不含 NPC 清单(按文件名加载),无需改动。
- 影响 `test_case_loader.py` / `test_session_manager.py` / `test_main.py` / `test_integration.py` 中构造 `NpcConfig` 的 fixture。

### 5.2 切换不再打断

`main.py` 的 `activate_npc` 分支:

- 移除 `ctx.suppress_npc_transcript(old_npc)`;
- 移除 `await router.interrupt_active()`;
- 保留 `npc_stop_audio` 下发(前端仍需立即静音,避免旧 NPC 尾巴继续播)。

`audio_router.py` 的 `set_active()`:

- 移除 `await old.client.cancel_response()` —— 这是「打断」的根源;
- `old.is_active = False` 必须**保留**(音频隔离靠它);
- **保留** 上下文注入。

`interrupt_active()` 在 PTT 移除后失去调用方,**一并删除**。

### 5.3 非活跃 NPC 字幕放行

`ActiveSession._on_npc_transcript_delta()` 当前按 `_frontend_active_npc` 丢弃非活跃 NPC 的增量,**改为不丢弃**,全部下发由前端按 `role` 分流。

`_on_npc_transcript()`(整段)本就不受 `_frontend_active_npc` 约束,无需改动。

`_on_npc_audio()` 的丢弃逻辑**保持不变**:非活跃 NPC 的音频仍不下发。即:切走后旧 NPC 说完的那句,**字幕会到、音频不会**——这正是未读角标想要的效果。

`_suppressed_npcs` 集合与 `suppress_npc_transcript()` 的两个调用方(`activate_npc`、`ptt_release`)都在本次改动中移除,届时没有调用方,**一并删除**(与 5.5 删死代码的处理一致)。若未来恢复「打断」需要它,可从 git 历史取回。

### 5.4 删除 PTT 链路

- `main.py` 的 `ptt_release` 分支;
- `aliyun_client.py` 的 `commit_and_respond()`;
- 前端 `ptt-button.js`。

### 5.5 删除评委死代码

- `backend/evaluator.py`、`backend/tests/test_evaluator.py`;
- `main.py` 中 `EvaluatorAgent` 的 import、构造、`ActiveSession.evaluator` 字段;
- `RoundTracker.get_current_rules()`(唯一调用方是 EvaluatorAgent);
- 前端 `evaluator-hint.js`、`training.js` 中的 `evaluator_hint` 监听、`ws.js` 的 `evaluator_hint` handler 槽位。
- `history-detail.js` 的 `evaluator_hint: "评委提示"` 角色标签映射:后端从未真正下发过该角色,
  历史表里不会有这类行,**一并删除**。

`RoundTracker` 本体保留:回合号仍写入 transcript,一路进到历史详情页。

> 注:`EvaluatorRule` / `rounds.json` 的 `evaluator_rules` 字段保留解析(不报错),以便未来恢复评委时无需改剧本格式。

### 5.6 WebSocket 协议调整

NPC 的转写消息里 `role` 就是 `npc_id`(`consumer` / `operator`),前端可据此分流,**无需改协议**。

但**调解员的转写需要补一个 `npc` 字段**。现状:

```json
{ "type": "transcript", "role": "mediator", "text": "...", "round": 1 }
```

前端无法判断这句话是说给谁的。若调解员说完立刻切标签,转写在切换后才到达,气泡会落进**新**
标签——错误的对话对象。

后端 `TranscriptLog` 里这条记录的 `npc_id` 本来就是听这句话的 NPC(`main.py` 的
`_on_npc_transcript` 已带),把它透出来即可:

```json
{ "type": "transcript", "role": "mediator", "text": "...", "round": 1, "npc": "consumer" }
```

前端据此把气泡放进 `history[npc]`,而不是 `history[state.active]`。

`transcript_delta`(流式)**不加** `npc`:它只驱动底部 ASR 回显,而回显区不分标签;真正落成气泡
的是整段 `transcript` 事件。

## 6. 前端设计

### 6.1 页面结构

`session.html` 按原型重写为四段:

```
.app (100dvh, max-width 480px)
├── .topbar        案例标题 + 退出按钮
├── .switcher      2 个标签(头像/角色名/最后消息预览/未读角标)
├── .chat-area     当前标签的对话气泡流 + 角色指示头
└── .bottom
    ├── .asr-echo  调解员语音实时转写回显
    └── .mic-bar   麦克风状态条(随 active 变色)
+ .modal-overlay   退出二次确认
```

### 6.2 状态模型

照原型的 `state`:

```js
{
  active: 'consumer',              // 当前标签
  unread: { consumer: 0, operator: 0 },
  history: { consumer: [], operator: [] }   // 各自独立的气泡列表
}
```

`role` 取值用后端的 `npc_id`(`consumer` / `operator`),不用原型示例里的 `merchant`,避免与剧本数据对不上。

### 6.3 组件增删

| 新增 | 职责 | 删除 | 原因 |
|---|---|---|---|
| `role-switcher.js` | 顶部 2 标签:切换、活跃态、未读角标、预览 | `ptt-button.js` | PTT 移除 |
| `chat-bubbles.js` | 气泡渲染:AI 白左、调解员深右、入场动画、自动滚底 | `avatar-button.js` | 被标签取代 |
| `mic-status-bar.js` | 底部状态条:文案与配色随 active 变化、声波动画 | `evaluator-hint.js` | 评委移除 |
| `exit-modal.js` | 退出二次确认(含蒙层点击关闭) | `transcript-panel.js` + `transcript-panel.test.mjs` | 被气泡取代 |

`transcript-panel.test.mjs` 的 3 个用例(打断冻结、整段替换流式行、占位行清理)随组件一并删除。其覆盖的「流式文本 → 整段替换」语义需要在 `chat-bubbles.js` 中以新单测重新覆盖。

### 6.4 消息分流

`training.js` 的 WS 处理按 `role` 分流:

- `transcript` / `transcript_delta`,role 为 `consumer` / `operator`:
  - 等于 `state.active` → 更新气泡(流式追加 → 整段替换);
  - 不等于 → `unread[role]++` + 更新该标签预览。
- `transcript` / `transcript_delta`,role 为 `mediator`:
  - 增量 → 底部 ASR 回显区(该区不分标签);
  - 整段 → 按消息携带的 `npc` 字段落成气泡进 `history[npc]`(见 5.6),**不用** `state.active`
    —— 否则说完立刻切标签会把气泡放错对象。
- `audio_chunk`:仅播放 active NPC 的(后端已只下发 active 的,前端无需再判)。

### 6.5 视觉

采用原型定义的 token,但**命名统一从 `merchant` 改为 `operator`,与后端 `npc_id` 对齐**:`--consumer-500: #E8834A` 暖色 / `--operator-500: #4A7BE8` 冷色 / `--ink-900: #1A1D23` 调解员气泡 / `--active-glow: #10B981` 呼吸点 / `--danger: #EF4444` 未读。`data-role` 属性同理用 `consumer` / `operator`,避免前端出现两套角色标识。

**范围限定:仅训练页。** 案例列表、历史、设置页本次不动——反馈集中在对话界面,全局换肤会让改动面失控。

保留既有移动端约束:`100dvh` + `body.training-active` 锁页面滚动、`env(safe-area-inset-bottom)` 适配、`.chat-area` 内部滚动。

## 7. 验证方案

### 7.1 第一步:两项阻塞性验证

这两项都不通过则本方案作废,须回到设计阶段。**先验证,再动其他任何代码。**

**(a) AudioWorklet 连续流可行性**

`audio.js:8` 记载该路径曾失败,必须先证明它现在可用。方式:Chromium 以
`--use-fake-device-for-media-stream` 启动假麦克风,打开训练页,确认:

1. worklet 的 `init` 消息到达主线程(证明模块加载成功);
2. `diag` 消息持续上报且帧数递增(证明 `process()` 被持续调用);
3. **后端收到非零字节的 `audio_chunk` 且持续到达**(证明全链路通)。

三项全过才继续。第 3 项要求「非零字节」**且**「后端确实收到」双重确认,不可只看前端日志——
前端打印了 SEND 不等于后端收到了。

若失败,退路是 `MediaStreamTrackProcessor`(Chrome 94+,Safari 不支持)或评估
ScriptProcessorNode(注意后端已废弃,且必须接 silent sink 而非 `destination`,否则麦克风→扬声器
反馈)。

**(b) 调解员转写 delta 事件是否真的下发**

底部 ASR 回显(需求 4.3)依赖 `conversation.item.input_audio_transcription.delta`。
现有 handler 已按该事件名处理,但 `aliyun_client.py:232-234` 的注释写明「如果服务端不发这种事件,
handler 永不触发也无害」——即**从未确认真实服务端是否下发**。

验证方式:连真实阿里云,调解员说一句话,查后端 DEBUG 日志中是否出现该事件。若不下发,
ASR 回显只能退化为「整段文本一次性出现」(用 `.completed` 事件),需求 4.3 的「边说边出字」
需要降级——届时需回到设计阶段确认可接受性。

### 7.2 第二步:后端

- 更新受影响测试(NPC 数量、删 evaluator/PTT 用例);
- 新增:非活跃 NPC 的 transcript 会被下发(未读角标的服务端前提);
- 目标:全绿。

### 7.3 第三步:前端

- 新增 `chat-bubbles.js` 单测,覆盖流式追加 → 整段替换、按 role 分流;
- 手动 QA 按更新后的 `scripts/qa_manual.md` 走一遍。

### 7.4 第四步:真机

必须在真手机上验证(此项无法自动化):

- 回声:扬声器外放时 NPC 是否听见自己;
- `silence_duration_ms: 800` 的判停手感;
- 半双工切换是否顺滑(有无吞字、有无卡顿);
- 手机浏览器需 HTTPS 才能 `getUserMedia`,用 `scripts/gen_https_cert.py` 生成证书后以 `--ssl-keyfile/--ssl-certfile` 起 uvicorn。

## 8. 已知取舍

| 取舍 | 说明 |
|---|---|
| 不能打断 NPC | 半双工的直接代价。NPC 说话时插嘴的字会被丢弃。选方案 2 可解除,但需真机确认回声可控。 |
| 非活跃 NPC 音频仍下发 | 说完的那句音频仍会传到前端再被丢弃,有带宽浪费。改为纯文本模式需在 `response.create` 层面区分,复杂度不划算,本期不做。 |
| 一句话可能跨两个 NPC | 调解员说到一半切标签,前半句给 A、后半句给 B。边缘情况,不做处理。 |
| 共享上下文与分标签视图的轻微不一致 | NPC 切换时被「简报」过对方的发言,但界面不显示这份简报(它不在任何标签的气泡里)。属于设定内的合理简化:调解员需要自己记住,这正是训练目标。 |
| 全局换肤未做 | 仅训练页采用新配色,与其他页面视觉不一致,属已知状态。 |

## 9. 不做的事

- WebRTC / `replaceTrack` / `GainNode` 门控(决策 1)。
- 完全上下文隔离(决策 2)。
- 合并时间线视图(已确认走分标签)。
- 评委角色与训练评分报告(决策 5)。
- 关键词自动高亮切换(PRD 3.2 提到「自动为辅」,本期不做——手动切换已满足需求,自动高亮是锦上添花)。
- 历史/设置页的视觉改版。
