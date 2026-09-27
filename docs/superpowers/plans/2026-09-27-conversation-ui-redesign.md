# 对话界面重设计 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把训练页从「按住说话 + 混合字幕流」改成「切到谁就直接说 + 分标签气泡」，音频采集从 MediaRecorder 整段批处理换成 AudioWorklet 连续流，NPC 从 3 个（含静默评委）降到 2 个。

**Architecture:** 保留现有 WebSocket 代理与 `NpcSession.is_active` 音频隔离不变。采集侧新增 `AudioCapture`（AudioWorklet → 主线程 16k 重采样 → 40ms 聚合 → base64），旧 `audio.js` 拆成 `audio-capture.js`（采集）+ `audio-player.js`（播放）。后端 `turn_detection` 由 manual 改 server_vad，切换 NPC 不再打断，非活跃 NPC 的整段转写照常下发（前端计未读）。前端训练页重写为 `state{active, unread, history}` 状态机。

**Tech Stack:** FastAPI + asyncio + websockets（后端，无 ORM，SQLite）；原生 ES module（前端，无构建步骤）；AudioWorklet / Web Audio API；pytest + pytest-asyncio；`node --test`

**Spec:** `docs/superpowers/specs/2026-09-27-conversation-ui-redesign.md`

## Global Constraints

- 后端启动必须 `cd backend/` 且 `PYTHONPATH=<项目根>`，两者缺一不可（见 `CLAUDE.md`）。
- 后端测试：`cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`
- 前端测试：`node --test "frontend/js/**/*.test.mjs"`（node 原生 runner，零依赖）。
  **不能传目录** —— 本机 Node 24 会把目录当 CJS 入口解析，报
  `Cannot find module .../components`；必须用 glob 或显式文件路径。
- 前端无构建步骤：ES module 直接 `<script type="module">`，禁止引入打包器或框架。
- 训练页必须用 `100dvh` + `body.training-active` 锁页面滚动，只有内容区内部滚动。
- 麦克风必须接 silent sink（gain=0），**绝不能**把采集节点接到 `destination`（麦克风→扬声器反馈）。
- 改动前端资源后必须手动提升 `frontend/service-worker.js` 的 `CACHE_VERSION`。
- 角色标识统一用后端 `npc_id`：`consumer` / `operator`。**不得**在前端引入 `merchant`。
- `AudioContext` 的创建与 `resume()` 必须在 `await getUserMedia` **之前**同步完成。
- 文案用中文；NPC 名取 `role_label`（`consumer` → 王女士，`operator` → 陈总）。
- 每个 Task 结束时提交一次，commit message 用中文，结尾附
  `Co-Authored-By: Claude Code <noreply@anthropic.com>`。

## 文件结构

| 文件 | 责任 |
|---|---|
| `frontend/js/audio-capture.js` (新) | 麦克风 → AudioWorklet → 16k 重采样 → 40ms 聚合 → PCM16 回调 |
| `frontend/js/audio-player.js` (新) | base64 PCM24k → 串行播放；静音/打断/空闲通知 |
| `frontend/js/components/chat-bubbles.js` (新) | 按角色分库的对话气泡流 |
| `frontend/js/components/role-switcher.js` (新) | 顶部 2 标签：活跃态 / 未读角标 / 最后消息预览 |
| `frontend/js/components/mic-status-bar.js` (新) | 底部：ASR 回显 + 「正在对 XX 说」状态条 |
| `frontend/js/components/exit-modal.js` (新) | 退出二次确认弹窗 |
| `frontend/js/test-helpers/dom.mjs` (新) | 共享的极简 fake DOM（3 个组件测试复用） |
| `frontend/js/pages/training.js` (重写) | 状态机 + WS 分流 + 半双工门控 |
| `frontend/css/training.css` (重写) | 训练页全部布局与角色配色 |
| `frontend/probe-worklet.html` + `frontend/js/pages/probe-worklet.js` (新，用完即删) | Task 2/3 的可行性探针 |
| `backend/main.py` (改) | 删 evaluator / PTT / suppress，加 `npc` 字段与 `npc_response_done` |
| `backend/audio_router.py` (改) | 去掉切换时的 `cancel_response`，删 `interrupt_active` |
| `backend/case_loader.py` (改) | `REQUIRED_NPCS` 去掉 `evaluator` |
| `backend/aliyun_client.py` (改) | 删 `commit_and_respond` |
| 删除 | `frontend/js/audio.js`、`components/{ptt-button,avatar-button,transcript-panel,evaluator-hint}.js`、`transcript-panel.test.mjs`、`backend/evaluator.py`、`backend/tests/test_evaluator.py`、`scripts/case_art_closure/npcs/evaluator.json` |

---

# 阶段 0：阻塞性验证

> spec 7.1：**这两项都不通过则本方案作废，须回到设计阶段。先验证，再动其他任何代码。**
> Task 1–3 期间不得修改任何生产文件（除探针页与 `audio-capture.js` 自身）。

---

### Task 1: 连续采集的纯函数层（重采样 + 聚合）

**Files:**
- Create: `frontend/js/audio-capture.js`
- Test: `frontend/js/audio-capture.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces:
  - `class StreamResampler { constructor(inputRate: number, outputRate = 16000); push(chunk: Float32Array): Float32Array; flush(): void }`
  - `class ChunkAggregator { constructor(sampleRate = 16000, targetMs = 40); push(chunk: Float32Array): Float32Array | null; flush(): Float32Array | null; readonly pending: number }`
  - `function floatToPCM16(samples: Float32Array): Uint8Array`

**背景（必读）：** worklet 每次 `process()` 只给 128 帧（48kHz 下约 2.7ms）。逐块上报会产
生约 375 条 WS 消息/秒，必须聚合成约 40ms 一条（16kHz 下 640 样本 = 1280 字节）。重采样
不能整块独立做——44.1kHz 时 `ratio = 2.75625` 不是整数，逐块独立处理会在每块边界丢样本，
累积漂移。因此 `StreamResampler` 必须跨块保留未消费的尾样本。

- [x] **Step 1: 写失败的测试**

创建 `frontend/js/audio-capture.test.mjs`：

```js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./audio-capture.js", import.meta.url), "utf8");
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const { StreamResampler, ChunkAggregator, floatToPCM16 } = await import(moduleUrl);

function ramp(n, start = 0) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (start + i) / 1000;
  return out;
}

test("StreamResampler returns the chunk untouched when rates already match", () => {
  const rs = new StreamResampler(16000, 16000);
  const chunk = ramp(128);
  const out = rs.push(chunk);
  assert.equal(out, chunk);
});

test("StreamResampler carries fractional samples across chunk boundaries", () => {
  const rs = new StreamResampler(48000, 16000);
  let total = 0;
  total += rs.push(ramp(128)).length;
  total += rs.push(ramp(128, 128)).length;
  // 256 样本 @48k → floor(256/3) = 85 样本 @16k
  assert.equal(total, 85);
});

test("StreamResampler averages the window instead of picking one sample", () => {
  const rs = new StreamResampler(48000, 16000);
  const chunk = new Float32Array(6);
  chunk.set([3, 6, 9, 12, 15, 18]);
  const out = rs.push(chunk);
  assert.equal(out.length, 2);
  assert.equal(out[0], 6);   // (3+6+9)/3
  assert.equal(out[1], 15);  // (12+15+18)/3
});

test("ChunkAggregator emits nothing until the target duration is reached", () => {
  const agg = new ChunkAggregator(16000, 40); // 640 samples
  assert.equal(agg.push(ramp(300)), null);
  assert.equal(agg.pending, 300);
  const out = agg.push(ramp(340));
  assert.equal(out.length, 640);
  assert.equal(agg.pending, 0);
});

test("ChunkAggregator flush drains the remainder, then reports empty", () => {
  const agg = new ChunkAggregator(16000, 40);
  agg.push(ramp(100));
  const out = agg.flush();
  assert.equal(out.length, 100);
  assert.equal(agg.pending, 0);
  assert.equal(agg.flush(), null);
});

test("ChunkAggregator ignores empty pushes", () => {
  const agg = new ChunkAggregator(16000, 40);
  assert.equal(agg.push(new Float32Array(0)), null);
  assert.equal(agg.pending, 0);
});

test("floatToPCM16 clamps and writes little-endian signed 16-bit", () => {
  const pcm = floatToPCM16(new Float32Array([0, 1, -1, 2, -2]));
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  assert.equal(pcm.length, 10);
  assert.equal(view.getInt16(0, true), 0);
  assert.equal(view.getInt16(2, true), 32767);
  assert.equal(view.getInt16(4, true), -32768);
  assert.equal(view.getInt16(6, true), 32767);   // 2 被 clamp 到 1
  assert.equal(view.getInt16(8, true), -32768);  // -2 被 clamp 到 -1
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `cd "C:/Project/python/消费者调解" && node --test frontend/js/audio-capture.test.mjs`
Expected: FAIL —— `Cannot find module`/`ENOENT` 读不到 `audio-capture.js`。

- [x] **Step 3: 实现**

创建 `frontend/js/audio-capture.js`：

```js
// 连续音频采集：麦克风 → AudioWorklet → 16kHz 重采样 → ~40ms 聚合 → PCM16
//
// 为什么必须聚合：AudioWorklet 的 process() 每 128 帧触发一次，48kHz 下约 2.7ms，
// 即约 375 条消息/秒。逐块发 WebSocket 会打爆连接。聚合到 40ms 后降到约 25 条/秒。
//
// 为什么重采样要跨块保留尾样本：44.1kHz 时 ratio = 2.75625 不是整数。
// 逐块独立处理会在每块边界丢掉不足一个窗口的样本，几秒后累积成明显的时间漂移。

/** 跨块安全的流式降采样器。 */
export class StreamResampler {
  constructor(inputRate, outputRate = 16000) {
    this._ratio = inputRate / outputRate;
    this._identity = this._ratio === 1;
    this._carry = new Float32Array(0);
    this._pos = 0; // 相对 carry 起点的浮点读取位置，恒在 [0, 1)
  }

  /** 送入一块输入，返回本次能产出的降采样样本（可能为空）。 */
  push(chunk) {
    if (this._identity) return chunk;

    const buf = new Float32Array(this._carry.length + chunk.length);
    buf.set(this._carry, 0);
    buf.set(chunk, this._carry.length);

    const out = [];
    let pos = this._pos;
    while (true) {
      const start = Math.floor(pos);
      const end = Math.ceil(pos + this._ratio);
      if (end > buf.length) break; // 窗口不完整，留到下一块
      let sum = 0;
      for (let i = start; i < end; i++) sum += buf[i];
      out.push(sum / (end - start));
      pos += this._ratio;
    }

    const consumed = Math.floor(pos);
    this._carry = buf.slice(consumed);
    this._pos = pos - consumed;
    return Float32Array.from(out);
  }

  /** 丢弃残留（暂停 / 停止时调用）。 */
  flush() {
    this._carry = new Float32Array(0);
    this._pos = 0;
  }
}

/** 把不定长的重采样输出攒成固定时长的块。 */
export class ChunkAggregator {
  constructor(sampleRate = 16000, targetMs = 40) {
    this._target = Math.round((sampleRate * targetMs) / 1000);
    this._buf = new Float32Array(0);
  }

  get pending() {
    return this._buf.length;
  }

  /** 攒够 targetMs 就返回整块，否则返回 null。 */
  push(chunk) {
    if (chunk.length === 0) return null;
    const buf = new Float32Array(this._buf.length + chunk.length);
    buf.set(this._buf, 0);
    buf.set(chunk, this._buf.length);
    if (buf.length < this._target) {
      this._buf = buf;
      return null;
    }
    this._buf = new Float32Array(0);
    return buf;
  }

  /** 取出不足一块的余量（停止 / 暂停时调用）。 */
  flush() {
    if (this._buf.length === 0) return null;
    const out = this._buf;
    this._buf = new Float32Array(0);
    return out;
  }
}

/** Float32 [-1,1] → 小端 16bit PCM 字节流。 */
export function floatToPCM16(samples) {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}
```

- [x] **Step 4: 跑测试确认通过**

Run: `cd "C:/Project/python/消费者调解" && node --test frontend/js/audio-capture.test.mjs`
Expected: PASS —— 7 个用例全绿。

- [x] **Step 5: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add frontend/js/audio-capture.js frontend/js/audio-capture.test.mjs
git commit -m "feat(audio): 新增流式重采样与 40ms 聚合的纯函数层"
```

---

### Task 2: AudioWorklet 全链路可行性探针【阻塞验证 a】

**Files:**
- Modify: `frontend/js/audio-capture.js`（在文件末尾追加 `AudioCapture` 类）
- Create: `frontend/probe-worklet.html`
- Create: `frontend/js/pages/probe-worklet.js`

**Interfaces:**
- Consumes: `StreamResampler`、`ChunkAggregator`、`floatToPCM16`（Task 1）
- Produces:
  - `class AudioCapture { constructor(opts?: { workletUrl?: string; targetMs?: number }); onChunk: ((pcm16: Uint8Array) => void) | null; onDiag: ((info: {type: string; frames?: number; rms?: number; sampleRate?: number}) => void) | null; onStateChange: ((state: "running" | "stopped" | "paused") => void) | null; readonly sampleRate: number | null; async start(): Promise<void>; async stop(): Promise<void>; setPaused(paused: boolean): void }`

**为什么要单独做探针页：** `frontend/js/audio.js:8` 的注释记载 AudioWorklet 曾被判定「在某些
浏览器环境下不被调用」而改走 MediaRecorder。这次要把它请回来，就必须先证明它可用——但在
证明之前，**不应该动训练页的任何生产代码**。探针页是一个独立的、用完即删的最小页面。

**验证标准（spec 7.1a，三项全过才算通过）：**
1. worklet 的 `init` 消息到达主线程；
2. `diag` 消息持续上报且 `frames` 递增；
3. **后端收到非零字节的 `audio_chunk` 且持续到达**。

第 3 项要求「非零字节」**且**「后端确实收到」双重确认。前端打印 SEND 不等于后端收到了，
必须去后端日志里核对。

- [x] **Step 1: 在 `audio-capture.js` 末尾追加 AudioCapture 类**

```js
/** 连续采集：麦克风 → AudioWorklet → 16k 重采样 → 40ms 聚合 → onChunk(PCM16)。 */
export class AudioCapture {
  constructor({ workletUrl = "/audio-worklet-processor.js", targetMs = 40 } = {}) {
    this.workletUrl = workletUrl;
    this.targetMs = targetMs;
    this.onChunk = null;
    this.onDiag = null;
    this.onStateChange = null;
    this.sampleRate = null;
    this._ctx = null;
    this._node = null;
    this._sink = null;
    this._stream = null;
    this._source = null;
    this._resampler = null;
    this._aggregator = null;
    this._paused = false;
  }

  async start() {
    // 必须同步创建 + resume：调用方要在用户手势的同步段里进入本函数，
    // 一旦先 await getUserMedia 再 resume()，手势上下文已失效（resume 静默失败）。
    if (!this._ctx) this._ctx = new AudioContext();
    if (this._ctx.state === "suspended") {
      this._ctx.resume().catch((e) => console.error("[capture] resume failed:", e));
    }
    this.sampleRate = this._ctx.sampleRate;
    console.log(`[capture] AudioContext sampleRate=${this.sampleRate} state=${this._ctx.state}`);

    await this._ctx.audioWorklet.addModule(this.workletUrl);

    this._stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });

    this._resampler = new StreamResampler(this.sampleRate, 16000);
    this._aggregator = new ChunkAggregator(16000, this.targetMs);

    this._source = this._ctx.createMediaStreamSource(this._stream);
    this._node = new AudioWorkletNode(this._ctx, "pcm-capture-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    this._node.port.onmessage = (e) => this._onWorkletMessage(e.data);
    this._source.connect(this._node);

    // silent sink：图必须接到某个终点，否则部分浏览器会跳过 process()。
    // 但绝不能接 destination —— 那会造成麦克风→扬声器反馈。
    this._sink = this._ctx.createGain();
    this._sink.gain.value = 0;
    this._node.connect(this._sink);
    this._sink.connect(this._ctx.destination);

    this._paused = false;
    this._emitState("running");
  }

  _onWorkletMessage(msg) {
    if (!msg) return;
    if (msg.type === "init" || msg.type === "diag") {
      if (this.onDiag) this.onDiag(msg);
      return;
    }
    if (msg.type !== "pcm") return;
    if (this._paused) return; // 半双工门控
    // stop() 之后可能还有 in-flight 的 postMessage 到达
    if (!this._resampler || !this._aggregator) return;

    const resampled = this._resampler.push(msg.pcm);
    const block = this._aggregator.push(resampled);
    if (!block) return;
    const pcm16 = floatToPCM16(block);
    if (this.onChunk) this.onChunk(pcm16);
  }

  /** 半双工门控：true 时丢弃工作线程送来的音频，并清掉残余缓冲。 */
  setPaused(paused) {
    if (this._paused === paused) return;
    this._paused = paused;
    if (paused && this._resampler) {
      this._resampler.flush();
      this._aggregator.flush();
    }
    this._emitState(paused ? "paused" : "running");
  }

  get isPaused() {
    return this._paused;
  }

  _emitState(state) {
    if (this.onStateChange) this.onStateChange(state);
  }

  async stop() {
    if (this._node) {
      this._node.port.onmessage = null;
      this._node.disconnect();
      this._node = null;
    }
    if (this._source) {
      this._source.disconnect();
      this._source = null;
    }
    if (this._sink) {
      this._sink.disconnect();
      this._sink = null;
    }
    if (this._stream) {
      this._stream.getTracks().forEach((t) => t.stop());
      this._stream = null;
    }
    if (this._ctx) {
      await this._ctx.close().catch(() => {});
      this._ctx = null;
    }
    this._resampler = null;
    this._aggregator = null;
    this._emitState("stopped");
  }
}
```

- [x] **Step 2: 建探针页**

创建 `frontend/probe-worklet.html`：

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AudioWorklet 探针</title>
  <style>
    body { font: 14px/1.6 monospace; padding: 16px; max-width: 640px; }
    #start { font-size: 18px; padding: 12px 24px; }
    .stat { margin-top: 12px; }
    .ok { color: #0a7d2c; }
    .bad { color: #b91c1c; }
  </style>
</head>
<body>
  <h1>AudioWorklet 可行性探针</h1>
  <p>session_id: <input id="sid" size="40" placeholder="从 /api/sessions 拿到，或从训练页 URL 复制"></p>
  <button id="start">开始采集</button>
  <div class="stat">init 消息：<span id="init">未收到</span></div>
  <div class="stat">worklet frames：<span id="frames">-</span></div>
  <div class="stat">最近 rms：<span id="rms">-</span></div>
  <div class="stat">本地已发 chunk：<span id="sent">0</span></div>
  <div class="stat">WS 状态：<span id="wsstate">未连接</span></div>
  <div class="stat">最后一条：<span id="last">-</span></div>
  <script type="module" src="./js/pages/probe-worklet.js"></script>
</body>
</html>
```

创建 `frontend/js/pages/probe-worklet.js`：

```js
// Task 2/3 用完即删的可行性探针。不参与生产路径。
import { AudioCapture } from "../audio-capture.js";
import { pcmBytesToBase64 } from "./probe-base64.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
$("sid").value = params.get("session_id") || "";

let ws = null;
let capture = null;
let sent = 0;
let initSeen = false;

const lines = [];

function log(msg) {
  const stamp = new Date().toISOString().slice(11, 23);
  lines.push(`[${stamp}] ${msg}`);
  console.log(msg);
  $("last").textContent = lines.slice(-3).join(" | ");
}

function connectWs(sessionId) {
  return new Promise((resolve, reject) => {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${proto}//${window.location.host}/ws/${sessionId}`);
    ws.onopen = () => {
      $("wsstate").textContent = "已连接";
      $("wsstate").className = "ok";
      // AudioRouter 在 active_npc 为空时直接 return，必须先激活一个
      ws.send(JSON.stringify({ type: "activate_npc", npc: "consumer" }));
      resolve();
    };
    ws.onerror = () => reject(new Error("WebSocket 连接失败"));
    ws.onclose = () => {
      $("wsstate").textContent = "已关闭";
      $("wsstate").className = "bad";
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "session_started") {
        log(`session_started npcs=${msg.npcs.map((n) => n.npc_id).join(",")}`);
      } else if (msg.type === "npc_activated") {
        log(`npc_activated ${msg.npc}`);
      } else if (msg.type === "transcript" || msg.type === "transcript_delta") {
        log(`WS ${msg.type} role=${msg.role} npc=${msg.npc || "-"} text=${(msg.text || msg.delta || "").slice(0, 30)}`);
      } else {
        log(`WS ${msg.type}`);
      }
    };
  });
}

$("start").addEventListener("click", async () => {
  const sessionId = $("sid").value.trim();
  if (!sessionId) {
    alert("先填 session_id");
    return;
  }
  $("start").disabled = true;

  try {
    await connectWs(sessionId);
  } catch (err) {
    alert(err.message);
    $("start").disabled = false;
    return;
  }

  capture = new AudioCapture();
  capture.onDiag = (info) => {
    if (info.type === "init") {
      initSeen = true;
      $("init").textContent = `已收到 (sampleRate=${info.sampleRate})`;
      $("init").className = "ok";
      log(`worklet init sampleRate=${info.sampleRate}`);
    } else {
      $("frames").textContent = String(info.frames);
      $("rms").textContent = info.rms.toFixed(5);
    }
  };
  capture.onStateChange = (s) => log(`capture state=${s}`);
  capture.onChunk = (pcm16) => {
    sent++;
    $("sent").textContent = String(sent);
    if (sent === 1 || sent % 25 === 0) {
      log(`SEND #${sent} bytes=${pcm16.length}`);
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "audio_chunk", data: pcmBytesToBase64(pcm16) }));
    }
  };

  try {
    await capture.start();
    log("capture started");
  } catch (err) {
    alert("采集启动失败：" + err.message);
    $("start").disabled = false;
  }
});
```

创建 `frontend/js/pages/probe-base64.js`（探针专用，随探针一起删；`audio.js` 里的
`pcmBytesToBase64` 会在 Task 14 被删，探针不能依赖它）：

```js
export function pcmBytesToBase64(uint8Array) {
  let binary = "";
  for (let i = 0; i < uint8Array.length; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  return btoa(binary);
}
```

- [x] **Step 3: 给探针页加静态路由**

修改 `backend/main.py`，在 `@app.get("/session.html")` 之前插入（**临时，Task 15 删除**）：

```python
    @app.get("/probe-worklet.html")
    async def probe_page():
        return FileResponse(FRONTEND_DIR / "probe-worklet.html")
```

- [x] **Step 4: 启动后端并建会话**

```bash
cd "C:/Project/python/消费者调解/backend"
PYTHONPATH="C:/Project/python/消费者调解" ../.venv/Scripts/python.exe \
  -m uvicorn main:app --host 0.0.0.0 --port 8000 --log-level debug
```

另开一个终端拿 session_id：

```bash
curl -s -X POST http://localhost:8000/api/sessions \
  -H "Content-Type: application/json" \
  -d '{"case_id":"case_art_closure"}'
```

记下返回的 `session_id`。**注意：这一步会立刻打开真实阿里云连接，闲置约 180 秒会被服务端断开，
所以拿到 id 后要马上做下一步。**

- [ ] **Step 5: 用假麦克风打开探针页并核对三项** ⛔ **需要真机，未执行。**

Chromium 启动（假麦克风会产生持续的测试音，`rms` 应明显非零）：

```bash
"C:/Program Files/Google/Chrome/Application/chrome.exe" \
  --use-fake-device-for-media-stream --use-fake-ui-for-media-stream \
  "http://localhost:8000/probe-worklet.html?session_id=<上一步的 session_id>"
```

点「开始采集」，然后在**页面**上核对：
1. `init 消息` 显示绿色 `已收到 (sampleRate=48000)`；
2. `worklet frames` 持续递增（每 100 帧 +100 左右）；
3. `本地已发 chunk` 持续递增。

最后去**后端终端**核对第 3 项的另一半——这是本 Task 的关键，前端计数不算数：

```
DEBUG:backend.main:[xxxxxxxx] RECV audio_chunk from mediator #1 bytes=1280 -> consumer
DEBUG:backend.main:[xxxxxxxx] RECV audio_chunk from mediator #11 bytes=1280 -> consumer
...
```

判定：
- `bytes=1280`（640 样本 × 2 字节）为**通过**；
- `bytes=0` 或日志完全不出现 → **不通过**；
- 前端在涨、后端没日志 → **不通过**（说明 WS 那条路断了，不是 worklet 的问题）。

- [ ] **Step 6: 记录结论并提交** ⛔ **结论待 Step 5 的真机观测填入；代码已随 `f73c663` 提交。**

在 `docs/reference/audio-worklet-verification.md` 写下：日期、sampleRate、chunk 字节数、
消息速率（chunk 数 / 秒）、三项是否全过。若失败，写下失败在哪一项以及前端/后端各自的表现。

```bash
cd "C:/Project/python/消费者调解"
git add frontend/js/audio-capture.js frontend/js/pages/probe-worklet.js \
        frontend/js/pages/probe-base64.js frontend/probe-worklet.html \
        backend/main.py docs/reference/audio-worklet-verification.md
git commit -m "test(audio): AudioWorklet 连续采集全链路探针与验证记录"
```

> **若本 Task 未通过：停下来，回到设计阶段。** 退路是 `MediaStreamTrackProcessor`
> （Chrome 94+，Safari 不支持）或 ScriptProcessorNode（已废弃，且必须接 silent sink）。

---

### Task 3: 调解员转写 delta 事件验证【阻塞验证 b】

**Files:**
- Modify: `scripts/case_art_closure/npcs/consumer.json`（`turn_detection`）
- Modify: `scripts/case_art_closure/npcs/operator.json`（`turn_detection`）
- Create: `docs/reference/asr-delta-verification.md`

**Interfaces:**
- Consumes: Task 2 的探针页
- Produces: 一个结论（服务端是否下发 `conversation.item.input_audio_transcription.delta`），写入文档。

**为什么需要这个验证：** 需求 4.3 的「ASR 回显边说边出字」依赖该事件。`aliyun_client.py:232-234`
已有 handler，但注释写明「如果服务端不发这种事件，handler 永不触发也无害」——**从未确认真实
服务端是否下发**。

**重要：本 Task 的结论不改变任何代码路径。** 前端的 `training.js` 会同时监听
`transcript_delta`（role=mediator → 追加回显）和 `transcript`（role=mediator → 落气泡）；
服务端不发 delta 时，回显只是退化为整段一次性出现，功能不缺失、代码不改。本 Task 的产出是
**一份给真机验收用的结论**——如果 delta 确实不下发，7.4 的真机验收就不能把「边说边出字」
列为通过标准。

- [x] **Step 1: 把两个 NPC 的 turn_detection 改成 server_vad**

编辑 `scripts/case_art_closure/npcs/consumer.json`，把

```json
  "turn_detection": "manual",
```

改为

```json
  "turn_detection": "server_vad",
```

`scripts/case_art_closure/npcs/operator.json` 做同样的改动。

（`aliyun_client.py:86-87` 的映射不变，`server_vad` 会被映射成
`{"type":"server_vad","threshold":0.5,"silence_duration_ms":800}`。）

- [ ] **Step 2: 重启后端，用真麦克风打开探针页** ⛔ **需要真机，未执行。**

按 Task 2 Step 4 的方式重启并新建会话，然后**不带 `--use-fake-device-for-media-stream`**
启动 Chrome（要用真麦克风说话）：

```bash
"C:/Program Files/Google/Chrome/Application/chrome.exe" \
  --use-fake-ui-for-media-stream \
  "http://localhost:8000/probe-worklet.html?session_id=<session_id>"
```

点「开始采集」，对着麦克风说一句完整的话（例如「王女士您好，我是本次调解的调解员」），
等约 3 秒让它判停。

- [ ] **Step 3: 在后端日志里找该事件** ⛔ **需要真机，未执行。**

```bash
grep -n "input_audio_transcription" backend.log
```

（若后端日志没落盘，直接看终端输出，或用 `--log-level debug` 起服务后滚屏查看。）

同时 grep 全部事件类型，确认服务端到底发了哪些：

```bash
grep -o "Aliyun event: type=[a-z_.]*" backend.log | sort | uniq -c
```

- [x] **Step 4: 把结论写进文档并提交**

创建 `docs/reference/asr-delta-verification.md`，必须包含：

- 日期与验证人；
- `conversation.item.input_audio_transcription.delta` **是否出现**（是/否）；
- 若出现：每句话大约收到几条 delta，delta 拼接后与 `.completed` 的文本是否一致；
- 若未出现：实际收到的是哪些事件（把 `uniq -c` 的输出贴进去）；
- **对 7.4 真机验收的影响**：delta 不下发时，「ASR 回显边说边出字」不作为验收项。

```bash
cd "C:/Project/python/消费者调解"
git add scripts/case_art_closure/npcs/consumer.json \
        scripts/case_art_closure/npcs/operator.json \
        docs/reference/asr-delta-verification.md
git commit -m "chore(script): turn_detection 改 server_vad，记录 ASR delta 事件验证结论"
```

---

# 阶段 1：后端

---

### Task 4: 去掉评委角色（NPC 3 → 2）

**Files:**
- Modify: `backend/case_loader.py:69`
- Modify: `backend/main.py:21`（import）、`main.py:164-166`、`main.py:285-286`
- Delete: `backend/evaluator.py`
- Delete: `backend/tests/test_evaluator.py`
- Delete: `scripts/case_art_closure/npcs/evaluator.json`
- Modify: `backend/tests/test_case_loader.py`、`test_session_manager.py`、`test_main.py`、`test_integration.py`
- Modify: `backend/round_tracker.py`（删 `get_current_rules`）

**Interfaces:**
- Consumes: 无
- Produces: `SessionManager.create()` 现在只建 2 条阿里云连接；
  `ActiveSession.__init__(session, log, router, tracker)` —— 第 5 个参数 `evaluator` 被移除。

**背景：** `EvaluatorAgent` 是死代码（`on_mediator_utterance()` 从未被调用过），且新原型只有
2 个标签。去掉它同时把会话从 3 条阿里云连接降到 2 条。

- [x] **Step 1: 改 REQUIRED_NPCS 并跑测试确认失败**

修改 `backend/case_loader.py:69`：

```python
REQUIRED_NPCS = ["consumer", "operator"]
```

Run:
```bash
cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q
```
Expected: FAIL —— fixture 里构造的 `evaluator` NPC 不再被加载，相关断言失败。

- [x] **Step 2: 改 ActiveSession 去掉 evaluator**

修改 `backend/main.py`。

删掉第 21 行：
```python
from backend.evaluator import EvaluatorAgent
```

把 `ActiveSession.__init__`（第 164-166 行）改为：

```python
    def __init__(self, session: Session, log: TranscriptLog, router: AudioRouter,
                 tracker: RoundTracker):
        self.session = session
        self.log = log
        self.router = router
        self.tracker = tracker
```

删掉 `self.evaluator = evaluator` 那一行。

把 `ws_endpoint` 里（第 285-286 行）的

```python
    evaluator = EvaluatorAgent(tracker, log)
    ctx = ActiveSession(session, log, router, tracker, evaluator)
```

改为：

```python
    ctx = ActiveSession(session, log, router, tracker)
```

- [x] **Step 3: 删 evaluator 死代码与剧本文件**

```bash
cd "C:/Project/python/消费者调解"
git rm backend/evaluator.py backend/tests/test_evaluator.py
git rm scripts/case_art_closure/npcs/evaluator.json
```

`backend/round_tracker.py` 里删掉 `get_current_rules()` 方法（唯一调用方是 `EvaluatorAgent`），
但**保留** `RoundTracker` 本体与 `rounds.json` 的 `evaluator_rules` 解析——回合号仍写入
transcript 进历史详情页，规则字段保留解析是为了将来恢复评委时不用改剧本格式。

- [x] **Step 4: 修 fixture**

Run:
```bash
cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q
```

按报错逐个修：
- `test_case_loader.py`：删掉「缺 evaluator 应报错」类用例，改成「缺 operator 应报错」；
- `test_session_manager.py` / `test_integration.py`：把构造 3 个 `NpcConfig` 的 fixture 改为 2 个，
  并把「连接数 == 3」的断言改成 `== 2`；
- `test_main.py`：删掉所有涉及 `evaluator` 的构造与断言。

- [x] **Step 5: 跑测试确认通过**

Run: `cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`
Expected: PASS（用例数比改动前少 5 个左右，全绿）。

- [x] **Step 6: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add -A backend/ scripts/
git commit -m "refactor: 去掉评委角色，NPC 由 3 个降为 2 个"
```

---

### Task 5: 切换 NPC 不再打断

**Files:**
- Modify: `backend/audio_router.py:21-53`（`set_active`）、`audio_router.py:65-76`（删）
- Modify: `backend/main.py:320-340`（`activate_npc` 分支）
- Test: `backend/tests/test_audio_router.py`、`backend/tests/test_main.py`

**Interfaces:**
- Consumes: 无
- Produces: `AudioRouter.set_active(npc_id, context_summary=None)` 不再调 `cancel_response()`；
  `AudioRouter.interrupt_active()` **被删除**（Task 6 会删掉它最后的调用方）。

**背景（spec 5.2）：** 现在切标签会调 `cancel_response()` 把旧 NPC 的话「掐断」。新设计要让旧
NPC 把当前这句说完——文本落到自己的标签并计未读，音频仍然丢弃。**未读角标能成立的前提就是
这句话会说完**，所以这个改动必须做。
`old.is_active = False` **必须保留**——音频隔离靠它，不是靠 `cancel_response()`。

- [x] **Step 1: 写失败的测试**

在 `backend/tests/test_audio_router.py` 末尾追加：

```python
@pytest.mark.asyncio
async def test_set_active_does_not_cancel_previous_npc(mock_npc_sessions):
    """切换 NPC 时不打断旧 NPC —— 打断的根源就是这里调 cancel_response()。"""
    router = AudioRouter(mock_npc_sessions)
    await router.set_active("consumer")

    await router.set_active("operator")

    consumer = mock_npc_sessions["consumer"]
    assert consumer.client.cancel_response.await_count == 0
    assert consumer.is_active is False
    assert mock_npc_sessions["operator"].is_active is True


@pytest.mark.asyncio
async def test_interrupt_active_is_gone():
    """PTT 移除后 interrupt_active 失去调用方，应一并删除。"""
    assert not hasattr(AudioRouter, "interrupt_active")
```

> 若 `mock_npc_sessions` fixture 的形态与上面不同，按 `test_audio_router.py` 里既有的 fixture
> 改这一行的取用方式，但**三个断言必须都在**：`await_count == 0`、旧的 `is_active is False`、
> 新的 `is_active is True`。

- [x] **Step 2: 跑测试确认失败**

Run:
```bash
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_audio_router.py -q
```
Expected: FAIL —— `cancel_response` 被调用了一次（`await_count == 1`）；`hasattr` 为真。

- [x] **Step 3: 改 audio_router.py**

把 `set_active` 里（第 34-39 行）的这段删掉：

```python
        # 旧的设为非激活,并取消它的 in-flight 响应(避免语音继续 stream 造成叠加)
        if self.active_npc and self.active_npc != npc_id:
            old = self._sessions[self.active_npc]
            old.is_active = False
            logger.info(f"AudioRouter: deactivated {self.active_npc} (response cancelled)")
            await old.client.cancel_response()
```

换成：

```python
        # 旧的设为非激活 —— 音频隔离靠 is_active，不靠 cancel_response()。
        # 这里刻意不取消旧 NPC 的响应：让它把当前这句说完，文本落到自己的标签计未读。
        if self.active_npc and self.active_npc != npc_id:
            old = self._sessions[self.active_npc]
            old.is_active = False
            logger.info(f"AudioRouter: deactivated {self.active_npc} (let it finish)")
```

整个删掉 `interrupt_active` 方法（第 65-76 行）。

- [x] **Step 4: 改 main.py 的 activate_npc 分支**

把 `main.py:320-340` 的分支替换为：

```python
            if msg_type == "activate_npc":
                npc_id = msg["npc"]
                old_npc = router.active_npc
                logger.info(
                    f"[{session_id[:8]}] SWITCH {old_npc} -> {npc_id}"
                )
                # 生成共享上下文摘要(让新 NPC 知道刚才别人说了什么)
                summary = log.get_summary_for_npc(npc_id)
                # 1) 通知客户端立刻静音 —— 旧 NPC 的音频仍在 stream，
                #    但前端不该再听到（它的整段文本稍后会作为未读出现）。
                await ws.send_json({"type": "npc_stop_audio"})
                # 2) 先更新前端激活标记 —— _on_npc_audio 会丢弃旧 NPC 的尾巴
                ctx._frontend_active_npc = npc_id
                # 3) 切换路由器:不取消旧 NPC 响应 + 注入上下文 + 触发新 NPC 响应
                await router.set_active(npc_id, context_summary=summary)
                # 4) 客户端解除静音
                await ws.send_json({"type": "npc_activated", "npc": npc_id})
```

注意与改动前的差异：**去掉了 `ctx.suppress_npc_transcript(old_npc)`**，
**保留了 `npc_stop_audio`**。

- [x] **Step 5: 跑测试确认通过**

Run:
```bash
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_audio_router.py -q
```
Expected: PASS

- [x] **Step 6: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add backend/audio_router.py backend/main.py backend/tests/test_audio_router.py
git commit -m "feat(router): 切换 NPC 不再打断，让旧 NPC 说完当前这句"
```

---

### Task 6: WS 协议调整（补 npc 字段 / 下发 response.done / 删 PTT）

**Files:**
- Modify: `backend/main.py:217-255`（`_on_npc_transcript` 补 `npc` 字段）、
  `main.py:257-265`（`_on_npc_response_started`）、`main.py:267-268`（`_on_npc_response_done`）、
  `main.py:357-378`（删 `ptt_release` 分支）
- Modify: `backend/aliyun_client.py:159-176`（删 `commit_and_respond`）
- Test: `backend/tests/test_main.py`、`backend/tests/test_aliyun_client.py`

**Interfaces:**
- Consumes: 无
- Produces（WS 服务端 → 前端）：
  - `{"type":"transcript","role":"consumer"|"operator"|"mediator","text":str,"round":int,"npc":str}`
    —— **新增 `npc`**，对 mediator 也带（值是说给谁听的 NPC）；
  - `{"type":"npc_response_done","npc":str}` —— **新增**，前端半双工门控靠它解除暂停；
  - 删除 `evaluator_hint`；删除客户端 `ptt_release`。

**为什么 mediator 的转写要补 `npc`：** 前端要把调解员的气泡放进 `history[npc]`，而不是
`history[state.active]`。否则调解员说完立刻切标签、转写在切换后才到达，气泡会落进**新**标签——
错误的对话对象。`TranscriptLog` 里这条记录的 `npc_id` 本来就是听这句话的 NPC，透出来即可。

**为什么 mediator 的 delta 不加 `npc`：** delta 只驱动底部 ASR 回显，回显区不分标签；
真正落成气泡的是整段 `transcript` 事件。

> ⚠️ **执行顺序警告（Step 5 删 `commit_and_respond` 之后生效）**
> Step 5 删掉 `AliyunClient.commit_and_respond` 之后，**Task 3 Step 1 的
> `turn_detection` → `"server_vad"` 变成硬依赖**：剧本里现在写的是 `"manual"`，
> 映射为 `None`，也就是关掉了阿里云的自动轮次检测；而 PTT 的显式
> `commit + response.create` 已经被删除。两者都不存在时，NPC **完全不会响应**，
> 表现为「说完话对方一直不回」。
> 这不是 bug，是本计划的既定顺序；但在 Task 3 Step 1 落地前，端到端跑不通。
> （Task 2 的探针只验证音频到没到后端，不需要 NPC 响应，不受影响。）

- [x] **Step 1: 写失败的测试**

在 `backend/tests/test_main.py` 末尾追加：

```python
@pytest.mark.asyncio
async def test_mediator_transcript_carries_target_npc(active_session_ctx):
    """调解员的整段转写必须带 npc 字段，前端才知道气泡该进哪个标签。"""
    ctx = active_session_ctx
    sent = []
    ctx._ws_send = sent.append

    await ctx._on_npc_transcript("consumer", "user", "王女士您好", )

    msg = [m for m in sent if m["type"] == "transcript"][0]
    assert msg["role"] == "mediator"
    assert msg["npc"] == "consumer"
    assert msg["text"] == "王女士您好"


@pytest.mark.asyncio
async def test_npc_response_done_is_forwarded(active_session_ctx):
    """response.done 必须下发给前端 —— 半双工门控靠它解除暂停。"""
    ctx = active_session_ctx
    sent = []
    ctx._ws_send = sent.append

    await ctx._on_npc_response_done("consumer")

    assert {"type": "npc_response_done", "npc": "consumer"} in sent
```

> `active_session_ctx` fixture 若不存在，按 `test_main.py` 里既有的 `ActiveSession` 构造方式
> 加一个（用 mock 的 `Session`，`npc_sessions` 至少含 `consumer` 与 `operator`）。

- [x] **Step 2: 跑测试确认失败**

Run:
```bash
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_main.py -q -k "npc_field or forwarded"
```
Expected: FAIL —— `KeyError: 'npc'`；第二条断言失败（`npc_response_done` 未下发）。

- [x] **Step 3: 补 npc 字段**

修改 `main.py` 的 `_on_npc_transcript`，把推送那段（第 236-239 行）改为：

```python
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "transcript",
                "role": role_label,
                "text": text,
                "round": self.tracker.current_round,
                # npc 对 NPC 发言就是它自己，对调解员发言则是"这句话说给谁听"。
                # 前端据此把调解员气泡放进正确的标签，而不是当前的 active 标签。
                "npc": npc_id,
            })
```

- [x] **Step 4: 下发 response.done**

把 `_on_npc_response_done`（第 267-268 行）改为：

```python
    async def _on_npc_response_done(self, npc_id: str):
        self.npc_responses_done[npc_id].set()
        # 下发给前端：半双工门控需要知道 NPC 这一轮说完了（音频可能还在播）。
        if hasattr(self, "_ws_send"):
            await self._ws_send({"type": "npc_response_done", "npc": npc_id})
```

- [x] **Step 5: 删 PTT 链路**

`main.py`：整个删掉 `elif msg_type == "ptt_release":` 分支（第 357-378 行）。
同时删掉 `suppress_npc_transcript()` 方法（第 193-195 行）与 `_suppressed_npcs` 集合
（第 180 行、第 219-224 行的检查、第 249-250 行的检查）——两个调用方都已移除，没有别的调用方。

`_on_npc_transcript` 删掉开头这段：

```python
        if npc_id in self._suppressed_npcs:
            logger.debug(
                f"[{self.session.session_id[:8]}] transcript DROP npc={npc_id} "
                f"(suppressed) text={text[:40]}"
            )
            return
```

`_on_npc_transcript_delta` 删掉这段：

```python
        if npc_id in self._suppressed_npcs:
            return
```

`_on_npc_response_started` 删掉 `self._suppressed_npcs.discard(npc_id)` 那一行。

`ActiveSession.__init__` 里删掉：
```python
        self._suppressed_npcs: set[str] = set()
```

`aliyun_client.py`：整个删掉 `commit_and_respond` 方法（第 159-176 行）。

- [x] **Step 6: 修测试**

Run: `cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`

- `test_main.py`：删掉所有 `ptt_release` 用例与涉及 `_suppressed_npcs` 的断言；
- `test_aliyun_client.py`：删掉 `commit_and_respond` 的用例。

- [x] **Step 7: 跑测试确认通过**

Run: `cd "C:/Project/python/消费者调解" && PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q`
Expected: PASS

- [x] **Step 8: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add backend/
git commit -m "feat(ws): 转写补 npc 字段、下发 response.done，删除 PTT 与字幕抑制链路"
```

---

### Task 7: 非活跃 NPC 的字幕放行

**Files:**
- Modify: `backend/main.py:244-255`（`_on_npc_transcript_delta`）
- Test: `backend/tests/test_main.py`

**Interfaces:**
- Consumes: 无
- Produces: `_on_npc_transcript_delta` 不再按 `_frontend_active_npc` 过滤；
  非活跃 NPC 的 `transcript` / `transcript_delta` 全部下发，由前端按 `role` 分流。

**背景（spec 5.3）：** 未读角标要求「切走后旧 NPC 说完的那句，字幕会到、音频不会」。
`_on_npc_audio` 的丢弃逻辑**保持不变**（音频仍不下发），只有 delta 的丢弃要取消。

- [x] **Step 1: 写失败的测试**

在 `backend/tests/test_main.py` 末尾追加：

```python
@pytest.mark.asyncio
async def test_inactive_npc_transcript_delta_is_still_forwarded(active_session_ctx):
    """切走后旧 NPC 的流式字幕仍要下发 —— 前端的未读角标依赖它。"""
    ctx = active_session_ctx
    ctx._frontend_active_npc = "operator"   # 当前在看经营者
    sent = []
    ctx._ws_send = sent.append

    await ctx._on_npc_transcript_delta("consumer", "assistant", "我还有话")

    assert {"type": "transcript_delta", "role": "consumer", "delta": "我还有话"} in sent


@pytest.mark.asyncio
async def test_inactive_npc_audio_is_still_dropped(active_session_ctx):
    """字幕放行，但音频不放行 —— 未读的那句话不该被听见。"""
    ctx = active_session_ctx
    ctx._frontend_active_npc = "operator"
    sent = []
    ctx._ws_send = sent.append

    await ctx._on_npc_audio("consumer", "AAAA")

    assert [m for m in sent if m["type"] == "audio_chunk"] == []
```

- [x] **Step 2: 跑测试确认失败**

Run:
```bash
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/test_main.py -q -k "inactive"
```
Expected: 第一个 FAIL（delta 被丢弃），第二个 PASS（音频本来就丢）。

- [x] **Step 3: 改 `_on_npc_transcript_delta`**

把 `main.py` 的 `_on_npc_transcript_delta` 改为：

```python
    async def _on_npc_transcript_delta(self, npc_id: str, role: str, delta: str):
        """流式转写增量:边说边出字。

        不过滤非活跃 NPC —— 切走后旧 NPC 说完的那句，字幕要照常送到前端，
        由前端按 role 分流成"未读"。音频则相反，仍由 _on_npc_audio 丢弃。
        不写 log（等 done 事件再统一落库）。
        """
        role_label = npc_id if role == "assistant" else "mediator"
        if hasattr(self, "_ws_send"):
            await self._ws_send({
                "type": "transcript_delta", "role": role_label, "delta": delta
            })
```

- [x] **Step 4: 跑测试确认通过**

Run:
```bash
cd "C:/Project/python/消费者调解"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q
```
Expected: PASS（全绿）

- [x] **Step 5: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add backend/main.py backend/tests/test_main.py
git commit -m "feat(ws): 非活跃 NPC 的流式字幕照常下发，音频仍丢弃"
```

---

# 阶段 2：前端基础件

---

### Task 8: 拆出 audio-player.js

**Files:**
- Create: `frontend/js/audio-player.js`
- Test: `frontend/js/audio-player.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces:
  - `class AudioPlayer { constructor(sampleRate = 24000); onIdle: (() => void) | null; playAudio(base64: string): void; stopAllAudio(): void; setMuted(muted: boolean): void; setOnAudioCut(cb: () => void): void; readonly isPlaying: boolean }`

**背景：** 现有 `frontend/js/audio.js` 同时管采集和播放，331 行。采集要整个换掉（改
AudioWorklet），播放（串行调度、静音、打断回调）是好的、要原样保留。拆成两个文件后，
Task 13 才有干净的接口可用。

**新增 `isPlaying` 与 `onIdle`：** 半双工门控需要「播放队列排空」这个信号，
现有 `audio.js` 只把它记在 `_lastPlaybackEndAt` 里给别处用，没有对外通知。

- [x] **Step 1: 写失败的测试**

创建 `frontend/js/audio-player.test.mjs`：

```js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// --- 极简 Web Audio 打桩 ---
class FakeSource {
  constructor() {
    this.buffer = null;
    this.onended = null;
    this.startedAt = null;
  }
  connect() {}
  start(at) { this.startedAt = at; }
  stop() {
    if (this.onended) this.onended();
  }
}

class FakeContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 24000;
    this.destination = {};
    this.created = [];
  }
  createBuffer(channels, length, rate) {
    return { duration: length / rate, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    const s = new FakeSource();
    this.created.push(s);
    return s;
  }
}

globalThis.AudioContext = FakeContext;

const source = await readFile(new URL("./audio-player.js", import.meta.url), "utf8");
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const { AudioPlayer } = await import(moduleUrl);

/** 4 字节 PCM16 = 2 样本 @24k = 0.083ms */
const PCM4 = btoa("\x00\x00\x00\x00");

test("isPlaying is false before anything is scheduled", () => {
  const p = new AudioPlayer();
  assert.equal(p.isPlaying, false);
});

test("playAudio schedules sources back to back and reports playing", () => {
  const p = new AudioPlayer();
  p.playAudio(PCM4);
  assert.equal(p.isPlaying, true);
  assert.equal(p._activeSources.length, 1);
});

test("onIdle fires once the last source ends", () => {
  const p = new AudioPlayer();
  let idle = 0;
  p.onIdle = () => { idle++; };
  p.playAudio(PCM4);
  p._activeSources[0].onended();
  assert.equal(idle, 1);
  assert.equal(p.isPlaying, false);
});

test("setMuted(true) stops playback and drops subsequent chunks", () => {
  const p = new AudioPlayer();
  p.setMuted(true);
  p.playAudio(PCM4);
  assert.equal(p._activeSources.length, 0);
  p.setMuted(false);
  p.playAudio(PCM4);
  assert.equal(p._activeSources.length, 1);
});

test("stopAllAudio notifies onAudioCut only when something was cut", () => {
  const p = new AudioPlayer();
  let cuts = 0;
  p.setOnAudioCut(() => { cuts++; });
  p.stopAllAudio();
  assert.equal(cuts, 0);
  p.playAudio(PCM4);
  p.stopAllAudio();
  assert.equal(cuts, 1);
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `cd "C:/Project/python/消费者调解" && node --test frontend/js/audio-player.test.mjs`
Expected: FAIL —— `ENOENT`，文件不存在。

- [x] **Step 3: 实现**

创建 `frontend/js/audio-player.js`：

```js
// NPC 音频播放：base64 PCM16 → AudioBuffer → 串行调度
//
// 串行调度（_nextPlayTime）避免连续 chunk 互相叠加。
// 播放队列排空时通过 onIdle 通知外部 —— 半双工门控靠它决定麦克风何时恢复上传。
export class AudioPlayer {
  constructor(sampleRate = 24000) {
    this.sampleRate = sampleRate;
    this.onIdle = null;        // 播放队列排空时回调
    this._ctx = null;
    this._activeSources = [];
    this._nextPlayTime = 0;
    this._isMuted = false;
    this._onAudioCut = null;
    this._lastPlaybackEndAt = 0;
  }

  /** 音频被主动切断时的回调（用于清掉界面上的"正在说话…"占位）。*/
  setOnAudioCut(callback) {
    this._onAudioCut = callback;
  }

  get isPlaying() {
    return this._activeSources.length > 0;
  }

  /** 距离最后一次播放结束过去了多少毫秒（无播放时返回极大值）。*/
  get msSincePlaybackEnd() {
    if (this.isPlaying) return 0;
    if (this._lastPlaybackEndAt === 0) return Number.MAX_SAFE_INTEGER;
    return performance.now() - this._lastPlaybackEndAt;
  }

  playAudio(base64Audio) {
    if (this._isMuted) return;
    if (!this._ctx) {
      this._ctx = new AudioContext({ sampleRate: this.sampleRate });
      this._nextPlayTime = 0;
    }
    const binary = atob(base64Audio);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    const samples = bytes.length / 2;
    if (samples === 0) return;
    const audioBuffer = this._ctx.createBuffer(1, samples, this.sampleRate);
    const channel = audioBuffer.getChannelData(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < samples; i++) {
      channel[i] = view.getInt16(i * 2, true) / 32768;
    }

    const now = this._ctx.currentTime;
    const startAt = Math.max(now, this._nextPlayTime);

    const source = this._ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this._ctx.destination);
    this._activeSources.push(source);
    source.onended = () => {
      const idx = this._activeSources.indexOf(source);
      if (idx >= 0) this._activeSources.splice(idx, 1);
      if (this._activeSources.length === 0) {
        this._lastPlaybackEndAt = performance.now();
        if (this.onIdle) {
          try { this.onIdle(); } catch (e) { console.error("[player] onIdle threw:", e); }
        }
      }
    };
    source.start(startAt);
    this._nextPlayTime = startAt + audioBuffer.duration;
  }

  /** 立即停止所有正在播放的音频（切换 NPC / 打断）。*/
  stopAllAudio() {
    const hadActive = this._activeSources.length > 0;
    for (const src of this._activeSources) {
      try { src.stop(); } catch { /* already stopped */ }
    }
    this._activeSources = [];
    if (this._ctx) this._nextPlayTime = this._ctx.currentTime;
    this._lastPlaybackEndAt = performance.now();
    // 只在确实有声音被切断时通知外部，避免空切触发误清
    if (hadActive && this._onAudioCut) {
      try { this._onAudioCut(); } catch (e) { console.error("[player] onAudioCut threw:", e); }
    }
  }

  /** 临时静音。muted=true 时 playAudio 直接丢弃，用于切换 NPC。*/
  setMuted(muted) {
    if (muted) this.stopAllAudio();
    this._isMuted = muted;
  }
}
```

- [x] **Step 4: 跑测试确认通过**

Run: `cd "C:/Project/python/消费者调解" && node --test frontend/js/audio-player.test.mjs`
Expected: PASS —— 5 个用例全绿。

- [x] **Step 5: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add frontend/js/audio-player.js frontend/js/audio-player.test.mjs
git commit -m "refactor(audio): 从 audio.js 拆出 AudioPlayer，新增 isPlaying/onIdle"
```

---

### Task 9: 共享 fake DOM 测试工具

**Files:**
- Create: `frontend/js/test-helpers/dom.mjs`

**Interfaces:**
- Consumes: 无
- Produces:
  - `installFakeDom(): void` —— 把 `globalThis.document` 换成极简实现
  - `loadModule(relativeUrl: string): Promise<any>` —— 读源文件、走 `data:` URL 导入
  - `class FakeElement`（含 `classList` / `dataset` / `querySelector(All)` / `appendChild` / `remove` / `textContent` / `scrollTop`）

**背景：** `transcript-panel.test.mjs` 里有 100 行手写 FakeElement，Task 10/11/12 的三个组件测试
都要用。先抽成共享工具，避免三份重复。`transcript-panel.test.mjs` 在本 Task 会被删掉
（它的组件在 Task 14 删除），所以不存在「再改它」的成本。

- [x] **Step 1: 实现（这是测试基础设施，自身靠被 Task 10 使用来验证）**

创建 `frontend/js/test-helpers/dom.mjs`：

```js
// node --test 用的极简 DOM 打桩。零依赖，不引 jsdom。
// 只实现组件真正用到的部分：classList / dataset / querySelector(All) / append / remove。
import { readFile } from "node:fs/promises";

export class FakeClassList {
  constructor(owner) {
    this.owner = owner;
    this.values = new Set();
  }
  setFromClassName(value) {
    this.values = new Set(String(value || "").split(/\s+/).filter(Boolean));
  }
  add(...names) { names.forEach((n) => this.values.add(n)); }
  remove(...names) { names.forEach((n) => this.values.delete(n)); }
  contains(name) { return this.values.has(name); }
  toString() { return [...this.values].join(" "); }
}

export class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.classList = new FakeClassList(this);
    this.dataset = {};
    this.attributes = {};
    this.children = [];
    this.parentElement = null;
    this.textContent = "";
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.value = "";
    this.disabled = false;
    this.hidden = false;
    this._html = "";
    this._listeners = {};
  }

  set className(v) { this.classList.setFromClassName(v); }
  get className() { return this.classList.toString(); }

  set innerHTML(v) { this._html = String(v); this.children = []; }
  get innerHTML() { return this._html; }

  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }

  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  }
  dispatch(type, event = {}) {
    (this._listeners[type] || []).forEach((fn) => fn(event));
  }

  get firstChild() { return this.children[0] || null; }

  append(...nodes) { nodes.forEach((n) => this.appendChild(n)); }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    child.parentElement = null;
    return child;
  }

  remove() { if (this.parentElement) this.parentElement.removeChild(this); }

  get scrollHeight() { return this.children.length; }

  /** 支持 ".a.b" / "[data-x]" / 标签名，可逗号分隔多组。 */
  querySelectorAll(selector) {
    const groups = String(selector).split(",").map((s) => s.trim()).filter(Boolean);
    const matches = [];
    const hit = (node) => groups.some((g) => {
      if (g.startsWith(".")) {
        return g.split(".").slice(1).filter(Boolean)
          .every((n) => node.classList.contains(n));
      }
      if (g.startsWith("[") && g.endsWith("]")) {
        const [k, v] = g.slice(1, -1).split("=");
        const key = k.startsWith("data-")
          ? k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
          : null;
        const actual = key ? node.dataset[key] : node.attributes[k];
        return v === undefined ? actual !== undefined : actual === v.replace(/^"|"$/g, "");
      }
      return node.tagName === g.toUpperCase();
    });
    const visit = (node) => {
      for (const child of node.children) {
        if (hit(child)) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

/** 装好 globalThis.document 与 requestAnimationFrame。 */
export function installFakeDom() {
  globalThis.document = {
    createElement: (tag) => new FakeElement(tag),
    getElementById: () => null,
  };
  globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };
  return globalThis.document;
}

/** 读源文件并以 data: URL 导入（绕开相对路径解析）。 */
export async function loadModule(relativeUrl) {
  const source = await readFile(relativeUrl, "utf8");
  const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  return import(url);
}
```

- [x] **Step 2: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add frontend/js/test-helpers/dom.mjs
git commit -m "test: 抽出共享的极简 fake DOM 测试工具"
```

---

### Task 10: role-switcher.js

**Files:**
- Create: `frontend/js/components/role-switcher.js`
- Test: `frontend/js/components/role-switcher.test.mjs`

**Interfaces:**
- Consumes: Task 9 的 `installFakeDom` / `loadModule`
- Produces:
  - `class RoleSwitcher { constructor(opts: { npcs: NpcInfo[]; onSwitch: (npcId: string) => void }); element: HTMLElement; setActive(npcId: string): void; setUnread(npcId: string, count: number): void; setPreview(npcId: string, text: string): void; clearUnread(npcId: string): void }`
  - `NpcInfo = { npc_id, name, display_name, role_label, avatar }`（后端 `session_started` 的 `npcs` 元素原样传入）

- [x] **Step 1: 写失败的测试**

创建 `frontend/js/components/role-switcher.test.mjs`：

```js
import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { RoleSwitcher } = await loadModule(
  new URL("./role-switcher.js", import.meta.url)
);

const NPCS = [
  { npc_id: "consumer", name: "王女士", display_name: "消费者", role_label: "王女士", avatar: "assets/consumer_wang.svg" },
  { npc_id: "operator", name: "培训机构负责人", display_name: "经营者", role_label: "陈总", avatar: "assets/operator_chen.svg" },
];

function makeSwitcher() {
  const switched = [];
  const el = new RoleSwitcher({ npcs: NPCS, onSwitch: (id) => switched.push(id) });
  return { el, switched };
}

test("renders one tab per npc with its role_label", () => {
  const { el } = makeSwitcher();
  const tabs = el.element.querySelectorAll(".switcher__tab");
  assert.equal(tabs.length, 2);
  assert.equal(tabs[0].querySelector(".switcher__name").textContent, "王女士");
  assert.equal(tabs[1].querySelector(".switcher__name").textContent, "陈总");
});

test("setActive marks exactly one tab and sets data-role for colouring", () => {
  const { el } = makeSwitcher();
  el.setActive("operator");
  const tabs = el.element.querySelectorAll(".switcher__tab");
  assert.equal(tabs[0].classList.contains("switcher__tab--active"), false);
  assert.equal(tabs[1].classList.contains("switcher__tab--active"), true);
  assert.equal(el.element.dataset.role, "operator");
});

test("clicking a tab reports the npc id and clears that tab's unread", () => {
  const { el, switched } = makeSwitcher();
  el.setUnread("operator", 3);
  el.setActive("consumer");

  el.element.querySelectorAll(".switcher__tab")[1].dispatch("click");

  assert.deepEqual(switched, ["operator"]);
  assert.equal(el.element.querySelectorAll(".switcher__tab")[1]
    .querySelector(".switcher__badge"), null);
});

test("setUnread shows a badge and caps the display at 9+", () => {
  const { el } = makeSwitcher();
  el.setUnread("consumer", 3);
  let badge = el.element.querySelectorAll(".switcher__tab")[0].querySelector(".switcher__badge");
  assert.equal(badge.textContent, "3");

  el.setUnread("consumer", 12);
  badge = el.element.querySelectorAll(".switcher__tab")[0].querySelector(".switcher__badge");
  assert.equal(badge.textContent, "9+");

  el.setUnread("consumer", 0);
  assert.equal(el.element.querySelectorAll(".switcher__tab")[0]
    .querySelector(".switcher__badge"), null);
});

test("setPreview updates only the target tab and truncates long text", () => {
  const { el } = makeSwitcher();
  const long = "一".repeat(80);
  el.setPreview("consumer", long);
  el.setPreview("operator", "可以分期");

  const tabs = el.element.querySelectorAll(".switcher__tab");
  assert.equal(tabs[1].querySelector(".switcher__preview").textContent, "可以分期");
  assert.ok(tabs[0].querySelector(".switcher__preview").textContent.length <= 30);
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `cd "C:/Project/python/消费者调解" && node --test frontend/js/components/role-switcher.test.mjs`
Expected: FAIL —— `ENOENT`，`role-switcher.js` 不存在。

- [x] **Step 3: 实现**

创建 `frontend/js/components/role-switcher.js`：

```js
// 顶部角色切换条：两个标签（头像 / 名字 / 最后消息预览 / 未读角标）
const PREVIEW_MAX = 24;

/** 取"说话时的名字"：operator 的 name 是"培训机构负责人"，太长，优先用 role_label。*/
function speakName(npc) {
  return npc.role_label || npc.name || npc.display_name || npc.npc_id;
}

export class RoleSwitcher {
  constructor({ npcs, onSwitch }) {
    this.npcs = npcs || [];
    this.onSwitch = onSwitch;
    this._unread = {};
    this._tabs = new Map();
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "switcher";
    for (const npc of this.npcs) {
      const tab = document.createElement("button");
      tab.className = "switcher__tab";
      tab.dataset.role = npc.npc_id;

      const avatar = document.createElement("div");
      avatar.className = "switcher__avatar";
      if (npc.avatar) {
        const img = document.createElement("img");
        img.src = npc.avatar;
        img.alt = "";
        img.addEventListener("error", () => { img.hidden = true; });
        avatar.appendChild(img);
      }
      const initial = document.createElement("span");
      initial.className = "switcher__initial";
      initial.textContent = speakName(npc).slice(0, 1);
      avatar.appendChild(initial);

      const text = document.createElement("div");
      text.className = "switcher__text";
      const name = document.createElement("div");
      name.className = "switcher__name";
      name.textContent = speakName(npc);
      const preview = document.createElement("div");
      preview.className = "switcher__preview";
      preview.textContent = "尚未发言";
      text.append(name, preview);

      const dot = document.createElement("span");
      dot.className = "switcher__dot";

      tab.append(avatar, text, dot);
      tab.addEventListener("click", () => {
        this.clearUnread(npc.npc_id);
        if (this.onSwitch) this.onSwitch(npc.npc_id);
      });

      this._tabs.set(npc.npc_id, { tab, preview, dot });
      el.appendChild(tab);
    }
    return el;
  }

  setActive(npcId) {
    this.element.dataset.role = npcId;
    this._tabs.forEach(({ tab }, id) => {
      tab.classList.toggle("switcher__tab--active", id === npcId);
    });
  }

  setUnread(npcId, count) {
    this._unread[npcId] = count;
    const entry = this._tabs.get(npcId);
    if (!entry) return;
    let badge = entry.tab.querySelector(".switcher__badge");
    if (count <= 0) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "switcher__badge";
      entry.tab.appendChild(badge);
    }
    badge.textContent = count > 9 ? "9+" : String(count);
  }

  clearUnread(npcId) {
    this.setUnread(npcId, 0);
  }

  setPreview(npcId, text) {
    const entry = this._tabs.get(npcId);
    if (!entry) return;
    const trimmed = String(text || "").trim();
    entry.preview.textContent = trimmed.length > PREVIEW_MAX
      ? trimmed.slice(0, PREVIEW_MAX) + "…"
      : (trimmed || "尚未发言");
  }
}
```

> 注意：`FakeClassList` 里没有 `toggle`。在 Task 9 的 `dom.mjs` 中补上：
>
> ```js
>   toggle(name, force) {
>     const on = force === undefined ? !this.values.has(name) : !!force;
>     if (on) this.values.add(name); else this.values.delete(name);
>     return on;
>   }
> ```

- [x] **Step 4: 跑测试确认通过**

Run: `cd "C:/Project/python/消费者调解" && node --test frontend/js/components/role-switcher.test.mjs`
Expected: PASS —— 5 个用例全绿。

- [x] **Step 5: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add frontend/js/components/role-switcher.js frontend/js/components/role-switcher.test.mjs \
        frontend/js/test-helpers/dom.mjs
git commit -m "feat(ui): 新增 role-switcher 角色切换条组件"
```

---

### Task 11: chat-bubbles.js

**Files:**
- Create: `frontend/js/components/chat-bubbles.js`
- Test: `frontend/js/components/chat-bubbles.test.mjs`

**Interfaces:**
- Consumes: Task 9 的 `installFakeDom` / `loadModule`
- Produces:
  - `class ChatBubbles { constructor(); element: HTMLElement; setRole(role: "consumer" | "operator"): void; readonly role: string; addMessage(role: string, text: string, round?: number): void; addPlaceholder(role: string): void; appendDelta(role: string, delta: string): void; clearLastPlaceholder(): void; lastMessage(role: string): { role: string; text: string; round: number } | null; reset(): void }`

**行为约定：**
- 内部按角色分库存消息（`_store[role] = [...]`）。**所有角色**的消息都入库，
  但只有 `role === 当前视图 role` 的才渲染成 DOM——这是未读角标能工作的前提。
- 同一个角色的流式行（`--streaming`）被整段 `transcript` 到达时**替换**，不追加新行。
- 占位行（`--placeholder`，文案"正在说话…"）同样被替换。

> 这三个语义原本由 `transcript-panel.test.mjs` 覆盖（打断冻结、整段替换流式行、占位行清理）。
> `transcript-panel.js` 在 Task 14 被删，其「流式 → 整段替换」的语义在这里以新单测重新覆盖。
> 「打断冻结」的场景随 PTT 与切换打断一起消失，不再覆盖。

- [x] **Step 1: 写失败的测试**

创建 `frontend/js/components/chat-bubbles.test.mjs`：

```js
import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { ChatBubbles } = await loadModule(new URL("./chat-bubbles.js", import.meta.url));

function bubblesOf(el, role) {
  return el.querySelectorAll(`.bubble--${role}`);
}

test("only the current role's messages are rendered", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "我们没钱", 1);
  b.addMessage("consumer", "我要退费", 1);

  assert.equal(bubblesOf(b.element, "operator").length, 0);
  assert.equal(bubblesOf(b.element, "consumer").length, 1);
  assert.equal(bubblesOf(b.element, "consumer")[0].textContent, "我要退费");
});

test("setRole re-renders the stored messages of the new role", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "我们没钱", 1);
  b.addMessage("consumer", "我要退费", 1);

  b.setRole("operator");
  assert.equal(b.role, "operator");
  assert.equal(bubblesOf(b.element, "operator").length, 1);
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
});

test("a placeholder is replaced by the final transcript, not appended to", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addPlaceholder("consumer");
  b.addMessage("consumer", "完整文字", 1);

  const bubbles = bubblesOf(b.element, "consumer");
  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].textContent, "完整文字");
  assert.equal(bubbles[0].classList.contains("bubble--placeholder"), false);
});

test("a streaming row is replaced by its final transcript", () => {
  const b = new ChatBubbles();
  b.setRole("operator");
  b.appendDelta("operator", "部分");
  b.appendDelta("operator", "文字");
  assert.equal(bubblesOf(b.element, "operator")[0].textContent, "部分文字");

  b.addMessage("operator", "部分文字完整版", 1);

  const bubbles = bubblesOf(b.element, "operator");
  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].textContent, "部分文字完整版");
});

test("delta for a non-active role never touches the DOM", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.appendDelta("operator", "不该出现");
  assert.equal(bubblesOf(b.element, "operator").length, 0);
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
});

test("lastMessage reflects the store regardless of the active view", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "我们没钱", 2);
  assert.deepEqual(b.lastMessage("operator"), { role: "operator", text: "我们没钱", round: 2 });
  assert.equal(b.lastMessage("consumer"), null);
});

test("clearLastPlaceholder removes an unfilled placeholder", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addPlaceholder("consumer");
  b.clearLastPlaceholder();
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
});

test("an empty view shows the empty hint", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  assert.equal(b.element.querySelector(".chat-empty").hidden, false);
  b.addMessage("consumer", "您好", 1);
  assert.equal(b.element.querySelector(".chat-empty").hidden, true);
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `cd "C:/Project/python/消费者调解" && node --test frontend/js/components/chat-bubbles.test.mjs`
Expected: FAIL —— `ENOENT`，`chat-bubbles.js` 不存在。

- [x] **Step 3: 实现**

创建 `frontend/js/components/chat-bubbles.js`：

```js
// 对话气泡区：按角色分库存消息，只渲染当前视图角色的那部分。
//
// 为什么要"分库存但不分库渲染"：非活跃角色的整段转写照常从后端到达（未读角标要用），
// 但它不能出现在当前屏幕上。所以存储与渲染必须分开。
const ROLES = ["consumer", "operator", "mediator"];

export class ChatBubbles {
  constructor() {
    this._store = { consumer: [], operator: [], mediator: [] };
    this._role = "consumer";
    this.element = this._render();
  }

  get role() {
    return this._role;
  }

  _render() {
    const el = document.createElement("div");
    el.className = "chat";

    const empty = document.createElement("div");
    empty.className = "chat-empty";
    empty.textContent = "开始对话后，内容会显示在这里";
    empty.hidden = false;

    const list = document.createElement("div");
    list.className = "chat__list";
    list.setAttribute("aria-live", "polite");

    el.append(empty, list);
    return el;
  }

  _list() {
    return this.element.querySelector(".chat__list");
  }

  _syncEmpty() {
    const empty = this.element.querySelector(".chat-empty");
    if (empty) empty.hidden = this._store[this._role].length > 0;
  }

  _scrollToBottom() {
    const list = this._list();
    list.scrollTop = list.scrollHeight;
  }

  /** 切换视图角色：清空 DOM，用该角色已存的消息重渲染。 */
  setRole(role) {
    this._role = ROLES.includes(role) ? role : "consumer";
    const list = this._list();
    list.innerHTML = "";
    for (const m of this._store[this._role]) {
      list.appendChild(this._buildBubble(m.role, m.text, m.round));
    }
    this._syncEmpty();
    this._scrollToBottom();
  }

  _buildBubble(role, text, round) {
    const safe = ROLES.includes(role) ? role : "mediator";
    const el = document.createElement("div");
    el.className = `bubble bubble--${safe}`;
    el.dataset.role = safe;
    el.textContent = text || "";
    if (round) el.dataset.round = String(round);
    return el;
  }

  _lastVisible(role) {
    const bubbles = this._list().querySelectorAll(`.bubble--${role}`);
    return bubbles[bubbles.length - 1] || null;
  }

  /** 记录一条完整消息。不属于当前视图时只入库，不渲染。 */
  addMessage(role, text, round = 0) {
    if (!ROLES.includes(role)) return;
    // 已有同角色的流式行/占位行 → 原地升级为最终文本，不新增一行
    if (role === this._role) {
      const last = this._lastVisible(role);
      if (last && (last.classList.contains("bubble--streaming")
                || last.classList.contains("bubble--placeholder"))) {
        last.classList.remove("bubble--streaming", "bubble--placeholder");
        last.textContent = text || "";
        if (round) last.dataset.round = String(round);
        this._store[role].push({ role, text, round });
        this._syncEmpty();
        this._scrollToBottom();
        return;
      }
    }
    this._store[role].push({ role, text, round });
    if (role === this._role) {
      this._list().appendChild(this._buildBubble(role, text, round));
      this._syncEmpty();
      this._scrollToBottom();
    }
  }

  /** NPC 音频开始播放时先插一行占位，等整段转写到达再替换。 */
  addPlaceholder(role) {
    if (role !== this._role) return;
    if (this._lastVisible(role)?.classList.contains("bubble--placeholder")) return;
    const el = document.createElement("div");
    el.className = `bubble bubble--${role} bubble--placeholder`;
    el.dataset.role = role;
    el.textContent = "正在说话…";
    this._list().appendChild(el);
    this._syncEmpty();
    this._scrollToBottom();
  }

  /** 流式追加。只对当前视图角色生效——听不到的声音不该在屏幕上逐字出现。 */
  appendDelta(role, delta) {
    if (!delta || role !== this._role) return;
    const last = this._lastVisible(role);
    if (last && last.classList.contains("bubble--streaming")) {
      last.textContent += delta;
    } else if (last && last.classList.contains("bubble--placeholder")) {
      last.classList.remove("bubble--placeholder");
      last.classList.add("bubble--streaming");
      last.textContent = delta;
    } else {
      const el = this._buildBubble(role, delta);
      el.classList.add("bubble--streaming");
      this._list().appendChild(el);
      this._syncEmpty();
    }
    this._scrollToBottom();
  }

  /** 音频被切断时清掉还没填上文字的占位行。 */
  clearLastPlaceholder() {
    const list = this._list();
    const ph = list.querySelector(".bubble--placeholder");
    if (ph) ph.remove();
    this._syncEmpty();
  }

  /** 供标签预览使用：某角色最后一条已落定的消息。 */
  lastMessage(role) {
    const arr = this._store[role];
    if (!arr || arr.length === 0) return null;
    return arr[arr.length - 1];
  }

  reset() {
    this._store = { consumer: [], operator: [], mediator: [] };
    this.setRole(this._role);
  }
}
```

- [x] **Step 4: 跑测试确认通过**

Run: `cd "C:/Project/python/消费者调解" && node --test frontend/js/components/chat-bubbles.test.mjs`
Expected: PASS —— 8 个用例全绿。

- [x] **Step 5: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add frontend/js/components/chat-bubbles.js frontend/js/components/chat-bubbles.test.mjs
git commit -m "feat(ui): 新增 chat-bubbles 分角色气泡组件"
```

---

### Task 12: mic-status-bar.js 与 exit-modal.js

**Files:**
- Create: `frontend/js/components/mic-status-bar.js`
- Create: `frontend/js/components/exit-modal.js`
- Test: `frontend/js/components/mic-status-bar.test.mjs`
- Test: `frontend/js/components/exit-modal.test.mjs`

**Interfaces:**
- Consumes: Task 9 的 `installFakeDom` / `loadModule`
- Produces:
  - `class MicStatusBar { constructor(); element: HTMLElement; setActive(npcId: string, speakName: string): void; setEcho(text: string): void; setEchoIdle(): void; setPaused(paused: boolean): void }`
  - `class ExitModal { constructor(opts: { onConfirm: () => void }); element: HTMLElement; open(): void; close(): void; readonly isOpen: boolean }`

- [x] **Step 1: 写失败的测试**

创建 `frontend/js/components/mic-status-bar.test.mjs`：

```js
import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { MicStatusBar } = await loadModule(new URL("./mic-status-bar.js", import.meta.url));

test("starts in the idle echo state", () => {
  const bar = new MicStatusBar();
  const echo = bar.element.querySelector(".asr-echo");
  assert.equal(echo.classList.contains("asr-echo--active"), false);
  assert.equal(echo.textContent, "等待调解员发言…");
});

test("setEcho shows the transcript and marks the echo active", () => {
  const bar = new MicStatusBar();
  bar.setEcho("王女士您好");
  const echo = bar.element.querySelector(".asr-echo");
  assert.equal(echo.textContent, "王女士您好");
  assert.equal(echo.classList.contains("asr-echo--active"), true);
});

test("setEchoIdle returns to the placeholder", () => {
  const bar = new MicStatusBar();
  bar.setEcho("王女士您好");
  bar.setEchoIdle();
  assert.equal(bar.element.querySelector(".asr-echo").textContent, "等待调解员发言…");
});

test("setActive changes the label and the data-role used for colouring", () => {
  const bar = new MicStatusBar();
  bar.setActive("operator", "陈总");
  assert.equal(bar.element.dataset.role, "operator");
  assert.equal(bar.element.querySelector(".mic-bar__label").textContent, "正在对陈总说");
});

test("setPaused swaps the label without losing the active role", () => {
  const bar = new MicStatusBar();
  bar.setActive("consumer", "王女士");
  bar.setPaused(true);
  assert.equal(bar.element.querySelector(".mic-bar__label").textContent, "对方正在说话…");
  assert.equal(bar.element.classList.contains("mic-bar--paused"), true);

  bar.setPaused(false);
  assert.equal(bar.element.querySelector(".mic-bar__label").textContent, "正在对王女士说");
  assert.equal(bar.element.classList.contains("mic-bar--paused"), false);
});
```

创建 `frontend/js/components/exit-modal.test.mjs`：

```js
import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { ExitModal } = await loadModule(new URL("./exit-modal.js", import.meta.url));

test("starts closed", () => {
  const m = new ExitModal({ onConfirm: () => {} });
  assert.equal(m.isOpen, false);
  assert.equal(m.element.hidden, true);
});

test("open and close toggle visibility", () => {
  const m = new ExitModal({ onConfirm: () => {} });
  m.open();
  assert.equal(m.isOpen, true);
  assert.equal(m.element.hidden, false);
  m.close();
  assert.equal(m.isOpen, false);
  assert.equal(m.element.hidden, true);
});

test("confirm calls onConfirm and closes", () => {
  let confirmed = 0;
  const m = new ExitModal({ onConfirm: () => { confirmed++; } });
  m.open();
  m.element.querySelector(".modal__confirm").dispatch("click");
  assert.equal(confirmed, 1);
  assert.equal(m.isOpen, false);
});

test("cancel closes without confirming", () => {
  let confirmed = 0;
  const m = new ExitModal({ onConfirm: () => { confirmed++; } });
  m.open();
  m.element.querySelector(".modal__cancel").dispatch("click");
  assert.equal(confirmed, 0);
  assert.equal(m.isOpen, false);
});

test("clicking the overlay closes without confirming", () => {
  let confirmed = 0;
  const m = new ExitModal({ onConfirm: () => { confirmed++; } });
  m.open();
  m.element.dispatch("click", { target: m.element });
  assert.equal(confirmed, 0);
  assert.equal(m.isOpen, false);
});

test("clicking inside the dialog does not close it", () => {
  const m = new ExitModal({ onConfirm: () => {} });
  m.open();
  m.element.querySelector(".modal__dialog").dispatch("click", {
    target: m.element.querySelector(".modal__dialog"),
  });
  assert.equal(m.isOpen, true);
});
```

- [x] **Step 2: 跑测试确认失败**

Run: `cd "C:/Project/python/消费者调解" && node --test "frontend/js/**/*.test.mjs"`
Expected: FAIL —— `mic-status-bar.js` / `exit-modal.js` 不存在。

- [x] **Step 3: 实现 mic-status-bar.js**

```js
// 底部区域：ASR 回显 + 麦克风状态条
export class MicStatusBar {
  constructor() {
    this._speakName = "";
    this._paused = false;
    this.element = this._render();
    this._renderLabel();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "mic-bar";
    el.dataset.role = "consumer";

    const echo = document.createElement("div");
    echo.className = "asr-echo";
    echo.textContent = "等待调解员发言…";

    const row = document.createElement("div");
    row.className = "mic-bar__row";
    const waves = document.createElement("span");
    waves.className = "mic-bar__waves";
    for (let i = 0; i < 3; i++) {
      const b = document.createElement("i");
      waves.appendChild(b);
    }
    const label = document.createElement("span");
    label.className = "mic-bar__label";
    row.append(waves, label);

    el.append(echo, row);
    return el;
  }

  _renderLabel() {
    const label = this.element.querySelector(".mic-bar__label");
    if (!label) return;
    if (this._paused) {
      label.textContent = "对方正在说话…";
      return;
    }
    label.textContent = this._speakName ? `正在对${this._speakName}说` : "准备开始";
  }

  setActive(npcId, speakName) {
    this.element.dataset.role = npcId;
    this._speakName = speakName || "";
    this._renderLabel();
  }

  setEcho(text) {
    const echo = this.element.querySelector(".asr-echo");
    echo.textContent = text || "";
    echo.classList.add("asr-echo--active");
  }

  setEchoIdle() {
    const echo = this.element.querySelector(".asr-echo");
    echo.textContent = "等待调解员发言…";
    echo.classList.remove("asr-echo--active");
  }

  setPaused(paused) {
    this._paused = !!paused;
    this.element.classList.toggle("mic-bar--paused", this._paused);
    this._renderLabel();
  }
}
```

- [x] **Step 4: 实现 exit-modal.js**

```js
// 退出二次确认弹窗
export class ExitModal {
  constructor({ onConfirm }) {
    this.onConfirm = onConfirm;
    this._open = false;
    this.element = this._render();
    this.element.hidden = true;
  }

  get isOpen() {
    return this._open;
  }

  _render() {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    // 点蒙层关闭（点对话框内部不关闭）
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) this.close();
    });

    const dialog = document.createElement("div");
    dialog.className = "modal__dialog";
    const title = document.createElement("h3");
    title.className = "modal__title";
    title.textContent = "结束本次调解？";
    const body = document.createElement("p");
    body.className = "modal__body";
    body.textContent = "结束后无法继续本次对话，记录会保存到训练历史。";

    const actions = document.createElement("div");
    actions.className = "modal__actions";
    const cancel = document.createElement("button");
    cancel.className = "modal__cancel";
    cancel.textContent = "继续调解";
    cancel.addEventListener("click", () => this.close());
    const confirm = document.createElement("button");
    confirm.className = "modal__confirm";
    confirm.textContent = "结束";
    confirm.addEventListener("click", () => {
      this.close();
      if (this.onConfirm) this.onConfirm();
    });
    actions.append(cancel, confirm);

    dialog.append(title, body, actions);
    overlay.appendChild(dialog);
    return overlay;
  }

  open() {
    this._open = true;
    this.element.hidden = false;
  }

  close() {
    this._open = false;
    this.element.hidden = true;
  }
}
```

- [x] **Step 5: 跑测试确认通过**

Run: `cd "C:/Project/python/消费者调解" && node --test "frontend/js/**/*.test.mjs"`
Expected: PASS —— `mic-status-bar`(5) + `exit-modal`(6) + `role-switcher`(5) + `chat-bubbles`(8) = 24 个用例全绿。

- [x] **Step 6: 提交**

```bash
cd "C:/Project/python/消费者调解"
git add frontend/js/components/mic-status-bar.js frontend/js/components/mic-status-bar.test.mjs \
        frontend/js/components/exit-modal.js frontend/js/components/exit-modal.test.mjs
git commit -m "feat(ui): 新增 mic-status-bar 与 exit-modal 组件"
```

---

# 阶段 3：前端集成

---

### Task 13: 训练页重写（状态机 + 分流 + 半双工门控）

**Files:**
- Rewrite: `frontend/js/pages/training.js`
- Modify: `frontend/css/training.css`（重写）
- Modify: `frontend/css/theme.css`（加角色 token）
- Modify: `frontend/js/ws.js`（`handlers` 换槽位）

**Interfaces:**
- Consumes: `AudioCapture`（Task 2）、`AudioPlayer`（Task 8）、`ChatBubbles`（Task 11）、
  `RoleSwitcher`（Task 10）、`MicStatusBar` + `ExitModal`（Task 12）、
  后端 WS 消息 `transcript{npc}` 与 `npc_response_done`（Task 6）
- Produces: 无（叶子节点）

**半双工门控的判定（spec 4.4）：** 「NPC 正在说话」= `npc_response_started` 之后，
到 `npc_response_done` **且** 播放队列排空 **且** 静默 500ms 为止。此期间
`capture.setPaused(true)`，麦克风音频不上传；之后自动恢复，全程零操作。

- [x] **Step 1: 改 ws.js 的 handler 槽位**

修改 `frontend/js/ws.js:6-16`：

```js
    this.handlers = {
      session_started: [],
      npc_activated: [],
      npc_stop_audio: [],
      npc_response_started: [],
      npc_response_done: [],
      transcript: [],
      transcript_delta: [],
      audio_chunk: [],
      session_ended: [],
      error: [],
    };
```

（去掉 `evaluator_hint`，补上 `npc_stop_audio` 与 `npc_response_done`——`npc_stop_audio`
此前就没在槽位里，只靠 `_dispatch` 的空数组兜底。）

- [x] **Step 2: 加角色配色 token**

在 `frontend/css/theme.css` 的 `:root` 块末尾（第 52 行 `--mic-size` 之后）追加：

```css
  /* 训练页角色配色（仅训练页使用，不污染其他页面的既有 token）*/
  --consumer-500: #e8834a;
  --consumer-100: #fdeee5;
  --consumer-700: #b85a2a;
  --operator-500: #4a7be8;
  --operator-100: #e8effd;
  --operator-700: #2a5ab8;
  --ink-900: #1a1d23;
  --ink-600: #3d4350;
  --ink-400: #6b7280;
  --active-glow: #10b981;
  --danger: #ef4444;
```

- [x] **Step 3: 重写 training.js**

覆盖 `frontend/js/pages/training.js`：

```js
// 训练主屏：状态机 + WS 分流 + 半双工门控
import { TrainingWS } from "../ws.js";
import { AudioCapture } from "../audio-capture.js";
import { AudioPlayer } from "../audio-player.js";
import { RoleSwitcher } from "../components/role-switcher.js";
import { ChatBubbles } from "../components/chat-bubbles.js";
import { MicStatusBar } from "../components/mic-status-bar.js";
import { ExitModal } from "../components/exit-modal.js";

const $app = document.getElementById("app");
const sessionId = new URLSearchParams(window.location.search).get("session_id");

if (!sessionId) {
  $app.innerHTML = '<div class="loading">缺少 session_id</div>';
  throw new Error("missing session_id");
}

// 锁死整页滚动，只有 .chat 内部滚动（手机 100vh 会把底部状态条挤出屏）
document.body.classList.add("training-active");

const state = {
  active: null,
  unread: { consumer: 0, operator: 0 },
};

const ws = new TrainingWS(sessionId);
const capture = new AudioCapture();
const player = new AudioPlayer();
let switcher = null;
let bubbles = null;
let micBar = null;
let exitModal = null;
let npcs = [];

let npcSpeaking = false;   // response.created → response.done
let resumeTimer = null;    // 播放排空后延迟 500ms 恢复，避开余音
let asrText = "";          // 调解员回显区当前累积的文本

const RESUME_DELAY_MS = 500;

// --- 调试日志 ---
const _t0 = Date.now();
const ts = () => `+${((Date.now() - _t0) / 1000).toFixed(2)}s`;
const debugLog = (msg) => console.log(`[FE ${ts()}] ${msg}`);

const speakName = (npc) => npc.role_label || npc.name || npc.display_name || npc.npc_id;

function showToast(msg) {
  const $toast = document.createElement("div");
  $toast.className = "toast";
  $toast.textContent = msg;
  document.body.appendChild($toast);
  setTimeout(() => $toast.remove(), 2000);
}

// ============ 半双工门控 ============

function updateGate() {
  const shouldPause = npcSpeaking || player.isPlaying;
  if (shouldPause) {
    if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; }
    capture.setPaused(true);
    micBar.setPaused(true);
    return;
  }
  // 播放刚排空，再等一小段避开余音，然后自动恢复上传
  if (resumeTimer) return;
  resumeTimer = setTimeout(() => {
    resumeTimer = null;
    if (npcSpeaking || player.isPlaying) return updateGate();
    capture.setPaused(false);
    micBar.setPaused(false);
    debugLog("mic resumed (NPC idle)");
  }, RESUME_DELAY_MS);
}

// ============ 渲染骨架 ============

function renderShell() {
  $app.innerHTML = `
    <div class="training-app">
      <div class="topbar">
        <span class="topbar__title" id="case-title">加载中…</span>
        <button class="topbar__exit" id="exit-btn" aria-label="结束训练">结束</button>
      </div>
      <div id="switcher-host"></div>
      <main class="chat-area">
        <div class="chat-area__head" id="chat-head">正在连接…</div>
        <div id="chat-host"></div>
      </main>
      <div id="mic-host"></div>
    </div>
  `;
}

function initComponents() {
  renderShell();

  bubbles = new ChatBubbles();
  document.getElementById("chat-host").replaceWith(bubbles.element);

  micBar = new MicStatusBar();
  document.getElementById("mic-host").replaceWith(micBar.element);

  exitModal = new ExitModal({
    onConfirm: () => ws.send({ type: "end_session" }),
  });
  document.body.appendChild(exitModal.element);

  player.setOnAudioCut(() => bubbles.clearLastPlaceholder());
  player.onIdle = () => updateGate();

  capture.onChunk = (pcm16) => {
    ws.send({ type: "audio_chunk", data: pcmBytesToBase64(pcm16) });
  };
  capture.onDiag = (info) => {
    if (info.type === "diag" && info.frames % 1000 < 100) {
      debugLog(`worklet frames=${info.frames} rms=${info.rms.toFixed(5)}`);
    }
  };
}

function buildSwitcher() {
  switcher = new RoleSwitcher({
    npcs,
    onSwitch: (npcId) => activateNpc(npcId),
  });
  const host = document.getElementById("switcher-host");
  host.replaceWith(switcher.element);
}

// ============ 切换 ============

function activateNpc(npcId) {
  if (state.active === npcId) return;
  debugLog(`activate ${npcId}`);
  state.active = npcId;
  state.unread[npcId] = 0;
  // 角色色靠 .training-app[data-role] 切换（不用 :has()，省得挑浏览器版本）
  document.querySelector(".training-app").dataset.role = npcId;
  switcher.setActive(npcId);
  switcher.clearUnread(npcId);
  bubbles.setRole(npcId);

  const npc = npcs.find((n) => n.npc_id === npcId);
  micBar.setActive(npcId, npc ? speakName(npc) : "");
  document.getElementById("chat-head").textContent =
    `正在与 ${npc ? speakName(npc) : npcId} 对话`;

  // 立刻静音：旧 NPC 的尾巴不该被听到（它的整段文本稍后会作为未读出现）
  player.setMuted(true);
  npcSpeaking = false;
  updateGate();

  ws.send({ type: "activate_npc", npc: npcId });
}

// ============ WS ============

function bindWSHandlers() {
  ws.on("session_started", (msg) => {
    document.getElementById("case-title").textContent = msg.case.title;
    npcs = msg.npcs;
    buildSwitcher();
    activateNpc(npcs[0].npc_id);
    showStartOverlay();
  });

  ws.on("npc_activated", (msg) => {
    debugLog(`npc_activated ${msg.npc}`);
    player.setMuted(false);
    updateGate();
  });

  ws.on("npc_stop_audio", () => {
    debugLog("npc_stop_audio → mute");
    player.setMuted(true);
  });

  ws.on("npc_response_started", (msg) => {
    if (msg.npc !== state.active) return;
    npcSpeaking = true;
    updateGate();
  });

  ws.on("npc_response_done", (msg) => {
    if (msg.npc !== state.active) return;
    npcSpeaking = false;
    updateGate();
  });

  ws.on("audio_chunk", (msg) => {
    if (msg.npc !== state.active) return; // 后端已过滤，这里兜底
    bubbles.addPlaceholder(msg.npc);
    player.playAudio(msg.data);
    updateGate();
  });

  ws.on("transcript", (msg) => {
    if (msg.role === "mediator") {
      // 用消息自带的 npc，不用 state.active —— 说完立刻切标签时，
      // 这句话的转写可能在切换后才到达，用 active 会放错对象。
      const target = msg.npc || state.active;
      onMessage(target, "mediator", msg.text, msg.round);
      asrText = "";   // 整段已落成气泡，回显区退场
      return;
    }
    onMessage(msg.role, msg.role, msg.text, msg.round);
  });

  ws.on("transcript_delta", (msg) => {
    if (msg.role === "mediator") {
      // 只驱动底部回显；回显区不分标签。
      // 服务端若不下发该事件，回显退化为整段一次性出现
      // （见 docs/reference/asr-delta-verification.md）
      asrText += msg.delta;
      micBar.setEcho(asrText);
      return;
    }
    // NPC 的流式字幕：只有当前视图角色才渲染（未读的那句听不到，也不该逐字出现）。
    // 预览不在这里更新 —— 逐字追加会把预览刷成半句话，等整段 transcript 到达时再更新。
    bubbles.appendDelta(msg.role, msg.delta);
  });

  ws.on("session_ended", () => {
    window.location.href = "./index.html";
  });

  ws.on("error", (msg) => showToast("连接异常：" + msg.message));
}

/** 消息落库 + 分流：正在看 → 渲染气泡；没在看 → 计未读 + 更新预览。 */
function onMessage(npcId, bubbleRole, text, round) {
  bubbles.addMessage(bubbleRole, text, round);

  if (bubbleRole === "mediator") {
    // 调解员的气泡不进任何标签的预览 —— 预览展示的是"这个角色最后说了什么"。
    micBar.setEchoIdle();
    return;
  }

  if (npcId !== state.active) {
    state.unread[npcId] = (state.unread[npcId] || 0) + 1;
    switcher.setUnread(npcId, state.unread[npcId]);
    debugLog(`unread ${npcId} = ${state.unread[npcId]}`);
  }
  switcher.setPreview(npcId, previewText(npcId));
}

/** 预览取该角色最后一条已落定的消息。 */
function previewText(npcId) {
  const last = bubbles.lastMessage(npcId);
  return (last && last.text) || "";
}

/**
 * 一次性"开始谈话"蒙层。
 *
 * 为什么必须有：AudioContext 必须在**用户手势的同步段**里创建 + resume，
 * 否则它会停在 suspended，AudioWorklet 的 process() 根本不会被调用。
 * 从首页点进来的那次点击属于上一个页面，手势上下文不会带到新页面。
 *
 * 这不是"按住说话"回来了 —— 整个对话过程仍然零操作，只是开场点一次。
 */
function showStartOverlay() {
  const overlay = document.createElement("div");
  overlay.className = "permission-overlay";

  const content = document.createElement("div");
  content.className = "permission-overlay__content";
  const title = document.createElement("h3");
  title.textContent = "准备开始";
  const body = document.createElement("p");
  body.textContent = "点击下方按钮授权麦克风。之后直接说话即可，无需再按任何按钮。";
  const btn = document.createElement("button");
  btn.className = "start-btn";
  btn.textContent = "开始谈话";
  content.append(title, body, btn);
  overlay.appendChild(content);
  document.body.appendChild(overlay);

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    btn.textContent = "正在启动…";
    try {
      // capture.start() 的第一段是同步的（建 context + resume），
      // 所以这里必须在 await 之前就进入它 —— 不能先 await 别的东西。
      await capture.start();
      debugLog(`capture started @${capture.sampleRate}Hz`);
      overlay.remove();
      updateGate();
    } catch (err) {
      overlay.remove();
      showPermissionOverlay(err.message);
    }
  });
}

function showPermissionOverlay(msg) {
  const $overlay = document.createElement("div");
  $overlay.className = "permission-overlay";
  const $content = document.createElement("div");
  $content.className = "permission-overlay__content";
  const h3 = document.createElement("h3");
  h3.textContent = "需要麦克风权限";
  const p1 = document.createElement("p");
  p1.textContent = msg;
  const p2 = document.createElement("p");
  p2.textContent = "请在浏览器设置中允许麦克风权限后刷新页面。";
  $content.append(h3, p1, p2);
  $overlay.appendChild($content);
  document.body.appendChild($overlay);
}

function pcmBytesToBase64(uint8Array) {
  let binary = "";
  for (let i = 0; i < uint8Array.length; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  return btoa(binary);
}

function bindExitButton() {
  document.getElementById("exit-btn").addEventListener("click", () => exitModal.open());
}

function init() {
  initComponents();
  bindWSHandlers();
  bindExitButton();
  ws.connect();
}

init();
```

- [x] **Step 4: 重写训练页样式**

覆盖 `frontend/css/training.css`：

```css
/* 训练页样式：仅作用于 .training-app，角色配色取自 theme.css 的 --consumer-*/--operator-* */

.training-app {
  display: flex;
  flex-direction: column;
  height: 100%;
  max-width: 480px;
  margin: 0 auto;
  --role-500: var(--consumer-500);
  --role-100: var(--consumer-100);
  --role-700: var(--consumer-700);
}

.training-app[data-role="operator"] {
  --role-500: var(--operator-500);
  --role-100: var(--operator-100);
  --role-700: var(--operator-700);
}

/* --- 顶栏 --- */
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  padding: max(var(--space-sm), env(safe-area-inset-top)) var(--space-md) var(--space-sm);
  flex: 0 0 auto;
}
.topbar__title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.topbar__exit {
  flex: 0 0 auto;
  padding: 6px 14px;
  border-radius: var(--radius-full);
  background: var(--bg-card);
  color: var(--danger);
  font-size: var(--text-sm);
  font-weight: 600;
  box-shadow: var(--shadow-sm);
}

/* --- 切换条 --- */
.switcher {
  display: flex;
  gap: var(--space-sm);
  padding: 0 var(--space-md) var(--space-sm);
  flex: 0 0 auto;
}
.switcher__tab {
  position: relative;
  flex: 1 1 0;
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  padding: var(--space-sm) 10px;
  border-radius: var(--radius-md);
  background: var(--bg-card);
  box-shadow: var(--shadow-sm);
  text-align: left;
  transition: background 0.22s, color 0.22s;
  min-width: 0;
}
.switcher__avatar {
  position: relative;
  flex: 0 0 auto;
  width: 34px;
  height: 34px;
  border-radius: var(--radius-full);
  background: var(--bg-secondary);
  overflow: hidden;
  display: grid;
  place-items: center;
}
.switcher__avatar img { width: 100%; height: 100%; object-fit: cover; }
.switcher__avatar img[hidden] + .switcher__initial { display: grid; }
.switcher__avatar:has(img:not([hidden])) .switcher__initial { display: none; }
.switcher__initial {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  font-weight: 700;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.switcher__text { min-width: 0; flex: 1 1 auto; }
.switcher__name {
  font-size: var(--text-sm);
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.switcher__preview {
  font-size: var(--text-xs);
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.switcher__dot {
  display: none;
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  border-radius: var(--radius-full);
  background: var(--active-glow);
}
.switcher__badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--radius-full);
  background: var(--danger);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  line-height: 18px;
  text-align: center;
}

.switcher__tab--active {
  background: var(--role-100);
  box-shadow: inset 0 0 0 2px var(--role-500);
}
.switcher__tab--active .switcher__name { color: var(--role-700); }
.switcher__tab--active .switcher__dot { display: block; animation: breathe 1.8s ease-in-out infinite; }

@keyframes breathe {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.7); }
}

/* --- 对话区 --- */
.chat-area {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0 var(--space-md);
}
.chat-area__head {
  flex: 0 0 auto;
  padding: var(--space-xs) 0 var(--space-sm);
  font-size: var(--text-xs);
  color: var(--text-muted);
  text-align: center;
}
.chat { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
.chat__list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: var(--space-sm);
  -webkit-overflow-scrolling: touch;
}
.chat-empty {
  margin: auto;
  color: var(--text-muted);
  font-size: var(--text-sm);
}

.bubble {
  max-width: 78%;
  padding: 10px 14px;
  border-radius: var(--radius-lg);
  font-size: var(--text-md);
  line-height: 1.5;
  word-break: break-word;
  animation: bubble-in 0.24s cubic-bezier(0.34, 1.3, 0.64, 1);
}
@keyframes bubble-in {
  from { opacity: 0; transform: translateY(6px) scale(0.96); }
  to { opacity: 1; transform: none; }
}

/* AI 角色：白底左对齐 */
.bubble--consumer,
.bubble--operator {
  align-self: flex-start;
  background: var(--bg-card);
  color: var(--ink-900);
  box-shadow: var(--shadow-sm);
  border-bottom-left-radius: var(--radius-sm);
}
.bubble--consumer { border-left: 3px solid var(--consumer-500); }
.bubble--operator { border-left: 3px solid var(--operator-500); }

/* 调解员：深色右对齐 */
.bubble--mediator {
  align-self: flex-end;
  background: var(--ink-900);
  color: #fff;
  border-bottom-right-radius: var(--radius-sm);
}

.bubble--placeholder,
.bubble--streaming {
  color: var(--ink-400);
  font-style: italic;
}
.bubble--streaming { font-style: normal; color: var(--ink-900); }

/* --- 底部 --- */
.mic-bar {
  flex: 0 0 auto;
  padding: var(--space-sm) var(--space-md) max(var(--space-md), env(safe-area-inset-bottom));
}
.asr-echo {
  min-height: 20px;
  margin-bottom: var(--space-sm);
  font-size: var(--text-sm);
  font-style: italic;
  color: var(--text-muted);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.asr-echo--active {
  font-style: normal;
  font-weight: 600;
  color: var(--role-700);
}
.mic-bar__row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-sm);
  padding: 14px;
  border-radius: var(--radius-full);
  background: var(--role-500);
  color: #fff;
  font-weight: 700;
  box-shadow: var(--shadow-md);
  transition: background 0.22s;
}
.mic-bar--paused .mic-bar__row {
  background: var(--bg-secondary);
  color: var(--text-muted);
  box-shadow: none;
}
.mic-bar__waves { display: inline-flex; align-items: flex-end; gap: 2px; height: 14px; }
.mic-bar__waves i {
  width: 3px;
  background: currentColor;
  border-radius: 2px;
  animation: wave 1s ease-in-out infinite;
}
.mic-bar__waves i:nth-child(1) { height: 6px; animation-delay: 0s; }
.mic-bar__waves i:nth-child(2) { height: 14px; animation-delay: 0.15s; }
.mic-bar__waves i:nth-child(3) { height: 9px; animation-delay: 0.3s; }
.mic-bar--paused .mic-bar__waves i { animation-play-state: paused; }
@keyframes wave {
  0%, 100% { transform: scaleY(0.5); }
  50% { transform: scaleY(1); }
}

/* --- 退出弹窗 --- */
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: var(--space-lg);
  background: var(--bg-overlay);
  backdrop-filter: blur(4px);
}
.modal__dialog {
  width: 100%;
  max-width: 320px;
  padding: var(--space-lg);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  box-shadow: var(--shadow-md);
  animation: bubble-in 0.2s ease-out;
  text-align: center;
}
.modal__title { font-size: var(--text-lg); margin-bottom: var(--space-sm); }
.modal__body { font-size: var(--text-sm); color: var(--text-secondary); margin-bottom: var(--space-lg); }
.modal__actions { display: flex; gap: var(--space-sm); }
.modal__cancel,
.modal__confirm {
  flex: 1 1 0;
  padding: 12px;
  border-radius: var(--radius-md);
  font-weight: 600;
}
.modal__cancel { background: var(--bg-secondary); color: var(--text-secondary); }
.modal__confirm { background: var(--danger); color: #fff; }

/* --- 麦克风权限兜底 --- */
.permission-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: var(--space-lg);
  background: var(--bg-overlay);
}
.permission-overlay__content {
  max-width: 340px;
  padding: var(--space-lg);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  box-shadow: var(--shadow-md);
  text-align: center;
}
.permission-overlay__content p {
  margin: var(--space-sm) 0 var(--space-md);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.start-btn {
  width: 100%;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--color-primary);
  color: #fff;
  font-size: var(--text-md);
  font-weight: 700;
}
.start-btn:disabled { opacity: 0.6; }

/* --- toast --- */
.toast {
  position: fixed;
  bottom: calc(120px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  z-index: 70;
  padding: 10px 18px;
  border-radius: var(--radius-full);
  background: rgba(26, 29, 35, 0.92);
  color: #fff;
  font-size: var(--text-sm);
  white-space: nowrap;
}
```

> 角色色由 `activateNpc()` 里设的 `.training-app[data-role]` 驱动，**不使用 `:has()`**
> （`role-switcher` 自身也设了一份 `.switcher[data-role]` 供组件单测断言，
> 但那不是配色入口）。

- [ ] **Step 5: 手动验证** ⛔ **被 Task 3 Step 1 阻塞** —— `commit_and_respond` 已删除，
  剧本里的 `turn_detection` 还是 `"manual"`（映射为 `None`），NPC 目前完全不会响应，
  跑起来只会看到「说完话对方一直不回」。必须等 Task 3 Step 1 落地后才能做。

```bash
cd "C:/Project/python/消费者调解/backend"
PYTHONPATH="C:/Project/python/消费者调解" ../.venv/Scripts/python.exe \
  -m uvicorn main:app --host 0.0.0.0 --port 8000 --log-level debug
```

建会话后在 Chrome 打开 `http://localhost:8000/session.html?session_id=...`，
逐项确认：

0. 出现「开始谈话」蒙层，点击后蒙层消失、浏览器弹麦克风授权，
   后端日志开始出现 `RECV audio_chunk from mediator ... bytes=1280`；
1. 顶部两个标签，点第二个 → 对话区清空并显示「正在与陈总对话」，底部状态条变蓝；
2. 底部 ASR 回显区在有语音时出现文字（若 delta 不下发则整段出现）；
3. 调解员说话 → 气泡靠右深色；NPC 回应 → 气泡靠左白色带角色色边；
4. NPC 说话期间底部显示「对方正在说话…」且灰色；说完自动变回角色色；
5. 听不到 NPC 时切到另一个标签再切回来，气泡仍在；
6. 点「结束」→ 弹窗 → 「继续调解」关闭、「结束」跳首页。

- [x] **Step 6: 提交**（`3efff41`；`audio-capture.js` 刻意未提交 —— 它属于 Task 2 的待验证改动）

```bash
cd "C:/Project/python/消费者调解"
git add frontend/js/pages/training.js frontend/js/ws.js \
        frontend/css/training.css frontend/css/theme.css
git commit -m "feat(training): 重写训练页为分标签气泡 + 自动对讲机"
```

---

### Task 14: 删旧组件、重写 session.html、提升缓存版本

**Files:**
- Rewrite: `frontend/session.html`
- Modify: `frontend/service-worker.js`（`CACHE_VERSION`）
- Delete: `frontend/js/audio.js`、`frontend/js/audio.js` 的引用
- Delete: `frontend/js/components/ptt-button.js`
- Delete: `frontend/js/components/avatar-button.js`
- Delete: `frontend/js/components/transcript-panel.js` + `transcript-panel.test.mjs`
- Delete: `frontend/js/components/evaluator-hint.js`
- Modify: `frontend/js/pages/history-detail.js`（删 `evaluator_hint` 标签映射）

**Interfaces:**
- Consumes: Task 8/10/11/12/13 的新模块
- Produces: 无

- [x] **Step 1: 确认旧组件已无引用**

Run:
```bash
cd "C:/Project/python/消费者调解"
grep -rn "ptt-button\|avatar-button\|transcript-panel\|evaluator-hint\|js/audio.js" frontend/ --include=*.js --include=*.html --include=*.mjs
```
Expected: 只命中被删文件自身。若有其他命中，先改掉再继续。

- [x] **Step 2: 删文件**

```bash
cd "C:/Project/python/消费者调解"
git rm frontend/js/audio.js \
       frontend/js/components/ptt-button.js \
       frontend/js/components/avatar-button.js \
       frontend/js/components/transcript-panel.js \
       frontend/js/components/transcript-panel.test.mjs \
       frontend/js/components/evaluator-hint.js
```

- [x] **Step 3: 重写 session.html**

覆盖 `frontend/session.html`：

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
  <meta name="theme-color" content="#1a1d23">
  <title>训练中 - 调解员训练</title>
  <link rel="manifest" href="./manifest.json">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="./css/theme.css">
  <link rel="stylesheet" href="./css/components.css">
  <link rel="stylesheet" href="./css/training.css">
</head>
<body>
  <div id="app">
    <div class="loading"><div class="loading__spinner"></div><span>加载中...</span></div>
  </div>
  <script type="module" src="./js/pages/training.js"></script>
</body>
</html>
```

- [x] **Step 4: 删 history-detail.js 的评委提示标签**

在 `frontend/js/pages/history-detail.js` 里删掉 `evaluator_hint: "评委提示"` 这一条角色标签映射。
（后端从未真正下发过该角色，历史表里不会有这类行。）

- [x] **Step 5: 提升 Service Worker 缓存版本**

修改 `frontend/service-worker.js` 里的 `CACHE_VERSION`，把数字加 1。

- [x] **Step 6: 跑全部测试**

Run:
```bash
cd "C:/Project/python/消费者调解"
node --test "frontend/js/**/*.test.mjs"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q
```
Expected: 前端全绿（`transcript-panel.test.mjs` 已随组件删除，其 3 个用例不再计入）；
后端全绿。

- [x] **Step 7: 提交**（`ce007b7`）

> ⚠️ 计划原本写的是 `git add -A frontend/` —— 那会把 Task 2 尚未验证的
> `audio-capture.js` 与 Task 2/3 的探针页一并提交，且挂在"删除旧组件"的信息下。
> 实际执行时改成了显式列文件。

```bash
cd "C:/Project/python/消费者调解"
git add -A frontend/
git commit -m "refactor(frontend): 删除 PTT/头像/字幕面板/评委组件，提升 SW 缓存版本"
```

---

### Task 15: 收尾——删探针、更新文档

**Files:**
- Delete: `frontend/probe-worklet.html`、`frontend/js/pages/probe-worklet.js`、
  `frontend/js/pages/probe-base64.js`、`backend/main.py` 的 `/probe-worklet.html` 路由
- Modify: `scripts/qa_manual.md`
- Modify: `CLAUDE.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: 全部前置 Task
- Produces: 无

- [ ] **Step 1: 删探针** ⛔ **被 Task 2 / Task 3 阻塞，不能执行。**
  这两个探针页正是 Task 2（AudioWorklet 全链路）与 Task 3（ASR delta）**唯一的验证手段**，
  而二者都还没跑。现在删掉等于把门永久焊死。必须等 Task 2/3 出结论后再删。

```bash
cd "C:/Project/python/消费者调解"
git rm frontend/probe-worklet.html frontend/js/pages/probe-worklet.js frontend/js/pages/probe-base64.js
```

删掉 `backend/main.py` 里这段（Task 2 加的）：

```python
    @app.get("/probe-worklet.html")
    async def probe_page():
        return FileResponse(FRONTEND_DIR / "probe-worklet.html")
```

- [x] **Step 2: 更新 QA 手册**

> ⚠️ 计划原写的是「修改 `scripts/qa_manual.md`（若不存在则创建）」并给了一份**只覆盖训练页**的
> 替换内容。该文件本来就存在，且含 index / history / history-detail / settings / PWA / 移动端
> 等仍然有效的用例 —— 照原样覆盖会把它们全部删掉。实际执行时改为**保留原有结构、只重写发生
> 变化的第 2/4/5/6 节**，并修正了本就错误的后端启动命令（原为 `cd backend && uvicorn ...`，
> 缺 PYTHONPATH 且用了裸 `uvicorn`）。

修改 `scripts/qa_manual.md`（若不存在则创建）：

```markdown
# 训练页手动 QA

## 准备
1. 后端：`cd backend && PYTHONPATH=<项目根> ../.venv/Scripts/python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000 --log-level debug`
2. 建会话：`curl -s -X POST http://localhost:8000/api/sessions -H "Content-Type: application/json" -d '{"case_id":"case_art_closure"}'`
3. 打开 `http://localhost:8000/session.html?session_id=<id>`

> 建会话会立刻打开 2 条阿里云连接，闲置约 180 秒会被服务端断开且后端不重连。
> 拿到 id 后请立刻开始。

## 桌面（可用假麦克风）
| # | 操作 | 期望 |
|---|---|---|
| 1 | 加载页面 | 顶部两个标签（王女士 / 陈总），底部状态条为暖色 |
| 1b | 点「开始谈话」 | 蒙层消失，浏览器弹麦克风授权；后端日志出现 `RECV audio_chunk` |
| 2 | 点「陈总」 | 对话区清空、指示头变「正在与陈总对话」、状态条变冷色 |
| 3 | 说话 | 底部 ASR 回显出现文字（delta 不下发时为整段出现） |
| 4 | 说完停顿 | 生成调解员气泡：右对齐、深色 |
| 5 | NPC 回应 | 白色气泡左对齐带角色色左边框；同时底部变「对方正在说话…」灰色 |
| 6 | NPC 说完 | 底部 500ms 内自动恢复角色色，无需任何操作 |
| 7 | NPC 说话期间切标签 | 旧 NPC 不被打断；切回后能看到它说完的整段气泡 |
| 8 | 未读 | 在 A 标签时 B 说话 → B 标签出现红色数字角标 |
| 9 | 点「结束」 | 弹窗出现；「继续调解」关闭且不跳转；「结束」跳首页 |

## 真机（必做，无法自动化）
| # | 检查项 | 说明 |
|---|---|---|
| 1 | 回声 | 扬声器外放时 NPC 是否听见自己。半双工门控是主防线，AEC 兜底 |
| 2 | 判停手感 | `silence_duration_ms: 800` 是否合适——过短会把思考停顿判为说完，过长则响应迟钝 |
| 3 | 半双工切换 | 有无吞字、有无卡顿 |
| 4 | HTTPS | 手机 `getUserMedia` 需要安全上下文。用 `scripts/gen_https_cert.py` 生成证书后以 `--ssl-keyfile/--ssl-certfile` 起 uvicorn，访问 `:8443` |
```

- [x] **Step 3: 更新 CLAUDE.md**

> 执行时的两处修正：CLAUDE.md 原文说「`EvaluatorAgent` 在 `main.py:285` 被构造并挂到
> `ctx.evaluator`」——**已不成立**，Task 4 把该类连同模块一起删了（`backend/` 下已无
> evaluator 模块），只剩下 `case_loader.py` 里没人消费的 `evaluator_rules` 解析。
> 另外单测示例原本指向 `test_evaluator.py`，该文件已随 Task 4 删除，改为
> `test_case_loader.py`。

`CLAUDE.md` 需要改这几处：

1. 「测试」小节：把前端命令改为 `node --test "frontend/js/**/*.test.mjs"`，测试数量按实际更新；
2. 「架构 → 关键不变量」：删掉 PTT 相关段落，改为描述 `turn_detection: server_vad` +
   半双工门控；
3. 「架构 → 会话装配」：把「3 个 NpcSession」改为「2 个」，并同步改数据流图里的
   `ptt_release` 一行；
4. 「前端约定」：把 PTT 时序硬约束那一段替换为 AudioWorklet 连续采集 + 40ms 聚合的说明；
5. 「已知缺口」：删掉「评委提示整条链路是断的」（评委已移除）与「README 说 54 passed」两条；
   保留 HTTPS 与无重连两条；新增一条记录
   `docs/reference/asr-delta-verification.md` 的结论。

- [x] **Step 4: 更新 README.md**

把测试数量改为实际数字（用第 6 步的命令跑一遍取真实值），并同步 NPC 数量的描述。

- [ ] **Step 5: 全量验证** ⛔ 单测部分已跑（后端 56 / 前端 40，全绿），
  但「按 QA 手册走一遍桌面部分」**被 Task 3 阻塞** —— 剧本 `turn_detection` 仍是 `"manual"`，
  NPC 不会响应，走不出第 4/5 节任何一条。

```bash
cd "C:/Project/python/消费者调解"
node --test "frontend/js/**/*.test.mjs"
PYTHONPATH=. .venv/Scripts/python.exe -m pytest backend/tests/ -q
```

再按 `scripts/qa_manual.md` 的桌面部分走一遍（真机部分需人工）。

- [ ] **Step 6: 提交** —— 已按下面的信息提交了 Step 2/3/4 **文档部分**；
  Step 1（删探针）与 Step 5 的桌面走查仍待 Task 2/3 落地后才能收尾。

> ⚠️ 计划原本写的是 `git add -A` —— 会把仓库根那两个未跟踪目录
> （`改进意见/`、`真实的剧本/`）以及 Task 2/3 的探针一起提交进来。**不要**照跑，
> 用显式文件列表。这两个目录至今未入库，属于本地素材。

```bash
cd "C:/Project/python/消费者调解"
git add -A
git commit -m "chore: 删除验证探针，更新 QA 手册与项目文档"
```

---

## 自检

**Spec 覆盖**

| Spec 章节 | 对应 Task |
|---|---|
| 3.2 采集 AudioWorklet | 1, 2 |
| 3.2 turn_detection server_vad | 3 |
| 3.2 切换不打断 | 5 |
| 3.2 NPC 3→2 | 4 |
| 3.2 分标签 + 气泡 | 11, 13 |
| 3.2 自动对讲机 | 13 |
| 4.2 采集与 silent sink | 2 |
| 4.3 发送聚合 40ms | 1 |
| 4.4 半双工门控 | 13 |
| 5.1 NPC 3→2 | 4 |
| 5.2 切换不打断 | 5 |
| 5.3 字幕放行 | 7 |
| 5.4 删 PTT | 6 |
| 5.5 删评委死代码 | 4, 14 |
| 5.6 WS 协议（npc 字段） | 6 |
| 6.1 页面结构 | 13, 14 |
| 6.2 状态模型 | 13 |
| 6.3 组件增删 | 10, 11, 12, 14 |
| 6.4 消息分流 | 13 |
| 6.5 视觉 | 13 |
| 7.1 两项阻塞验证 | 2, 3 |
| 7.2 后端测试 | 4–7 |
| 7.3 前端单测 | 10, 11, 12 |
| 7.4 真机 | 15（QA 手册） |

**与 spec 的有意偏差（需知悉）**

1. **spec 6.4 说非活跃角色的 `transcript_delta` 也要 `unread++`。** 计划改为
   「非活跃角色的 delta 直接忽略，只在整段 `transcript` 到达时计一次未读」。
   理由：delta 是逐字的，按它计未读会得到几十的数字；而且非活跃 NPC 的音频被丢弃，
   用户听不到，屏幕上逐字滚动一句听不到的话反而更困惑。最终计数在整段到达时 +1，
   语义也更接近「有 1 条新消息」。
2. **spec 5.2 未提及要新增 `npc_response_done` 下发。** 计划在 Task 6 补上——
   半双工门控需要「NPC 这一轮说完了」这个信号，否则只能靠播放状态猜，NPC 说话中的
   停顿会被误判为说完而导致麦克风提前打开。
3. **spec 未规定重采样需要跨块保留尾样本。** 计划用 `StreamResampler` 解决——
   44.1kHz 下 ratio 非整数，逐块独立处理会累积漂移。
4. **spec 4.4 说半双工门控「全程零操作」，计划加了一次性的「开始谈话」蒙层。**
   理由：`AudioContext` 必须在用户手势的同步段里创建 + resume，否则停在 `suspended`，
   AudioWorklet 的 `process()` 不会被调用。从首页点进来的那次点击属于上一个页面，
   手势上下文不带入新页面。这与被否掉的「每次发言先按一下」是两回事——整个对话过程
   仍然零操作，只是开场点一次。**这是本计划相对 spec 唯一增加的用户可见交互。**

**执行期间发现的计划缺陷（Task 4–13 已修，记录备查）**

1. **Task 6 / Task 7 的测试片段把 `_ws_send` 写成 `sent.append`。** `_ws_send` 是被 `await`
   调用的，而 `list.append` 返回 `None` → `TypeError`。已改为
   `active_session_ctx` fixture 返回的 async 收集器。
2. **Task 9 的 `FakeElement` 把 `scrollHeight` 同时写成构造字段和原型 getter。**
   原型上只有 getter 时，严格模式（ES module）下赋值直接抛 `TypeError`。
   已删掉构造字段。另加了「不支持的选择器直接抛错」的守卫——原实现会静默返回空，
   让测试给出误导性失败（例如复合选择器 `.tab[data-npc="x"]` 匹配不到任何东西）。
3. **Task 11 的 `_syncEmpty()` 按 store 判断空态。** 占位行（"正在说话…"）尚未进 store，
   于是会出现「占位气泡 + 空态提示」同时显示。已改为按 `list.children.length` 判断。
4. **`node --test <目录>` 在本机 Node 24 上不可用** —— 目录被当成 CJS 入口解析，
   报 `Cannot find module .../components`。全部改用 `node --test "frontend/js/**/*.test.mjs"`。
   Task 12 的 Step 2 若照原样跑，会因这个原因"失败"而不是因为文件不存在。
5. **Task 13 Step 4 的 `.chat-empty` 用 `margin: auto` 居中，实际不会居中。**
   `.chat__list` 是 `flex: 1 1 auto`，会吃光容器的全部剩余空间，
   于是 `.chat-empty` 的 auto 外边距恒为 0 —— 提示会贴在顶部。
   已改为绝对定位 + `place-items: center`。这类"容器没剩余空间"的问题
   组件单测看不出来（假 DOM 不算布局），只有真机或截图能发现。
6. **Task 13 Step 4 漏了 `.mic-bar__label` 与 `.permission-overlay__content h3`。**
   这两个元素在组件里真实存在（`mic-status-bar.js` / `showStartOverlay()`），
   但没有对应规则。已补上（`.mic-bar__label` 主要靠 `.mic-bar__row` 继承，
   补规则是为了把意图写明确）。
7. **`bubbles.addMessage()` 的真实签名是 `(pocket, speaker, text, round)`，不是
   计划里写的 `(role, text, round)`。** 根因见 `cb7eed7`：按说话人分库时
   mediator 气泡永远渲染不出来，必须按对话对象（pocket）分库、消息自带说话人。
   Task 13 的 `training.js` 已按新签名调用。
8. **`ws.js` 的 `_dispatch` 把 handler 抛出的异常冒泡到 `onmessage` 的
   `catch` 里，统一打成 `"WS parse error"`。** 烟测时一个真实错误
   （harness 没打桩 `AudioContext`）就伪装成了 JSON 解析失败，很容易误导排查。
   本次未改（超出 Task 13 范围），但值得单独修：应把 handler 异常与
   `JSON.parse` 异常分开报告。
9. **静态资源没有 `Cache-Control`，导致「刷新后界面还是旧的」。** 人工验证
   Task 14 结果时发现：浏览器拿到了新 `session.html`，却仍在用旧的
   `js/pages/training.js` + `css/training.css`。根因是 `FileResponse` /
   `StaticFiles` 只发 `etag` + `last-modified`，**没有 `Cache-Control`**；
   缺这个头时浏览器按启发式新鲜度（约 `last-modified` 至今的 10%）直接复用
   旧副本，那段时间内连请求都不发（服务器访问日志里确实没有对应 GET）。
   导航请求（主文档）会被强制回源，子资源不会 —— 所以表现成"新壳配旧皮"，
   极易误判成 Service Worker 缓存问题（实际 SW 是网络优先，不是它）。
   已在 `main.py` 加 `@app.middleware("http")` 对非 `/api/` 路径统一发
   `Cache-Control: no-cache`（可缓存但必须先校验，未变时仍是 304）。
   这同时修好了 CLAUDE.md 里"无构建步骤，改完刷新即可"这一约定 —— 缺这个头
   时该约定本来是不成立的。

**类型一致性**

- `capture.onChunk(pcm16: Uint8Array)` → `training.js` 的 `pcmBytesToBase64(uint8Array)` ✓
- `player.onIdle` / `player.isPlaying` → `training.js` 的 `updateGate()` ✓
- `bubbles.addMessage(pocket, speaker, text, round)` / `lastMessage(pocket)` → `training.js` 的
  `onMessage()` / `previewText()` ✓（签名已在 `cb7eed7` 修正，见缺陷 7）
- `switcher.setActive/setUnread/clearUnread/setPreview` → `training.js` 的
  `activateNpc()` / `onMessage()` ✓
- `micBar.setActive/setEcho/setEchoIdle/setPaused` → `training.js` ✓
- 后端 `transcript.npc` → `training.js` 的 `msg.npc` ✓
- 后端 `npc_response_done.npc` → `training.js` 的 `msg.npc` ✓

---

## 剩余人工验证（本机无法完成，移交到服务器测试）

**代码已全部落地**（后端 56 / 前端 54 测试通过）。剩下这 4 项只能在真机或真服务器上做。

### 先满足环境条件

- **HTTPS（或 localhost）。** `http://<局域网IP>:8000` 与 `http://<公网IP>:8000` 都是不安全
  上下文，浏览器**不会提供麦克风接口** —— 训练页会直接显示「麦克风不可用：当前页面不是安全
  上下文」。这是浏览器硬性限制，不是 bug。做法见 `scripts/qa_manual.md` 的「服务器 / 远程访问」。
- **建会话后 180 秒内开口。** `POST /api/sessions` 立刻打开 2 条阿里云 WebSocket，闲置约
  180 秒被服务端断开，后端没有重连逻辑。
- `.env` 里有有效的 `DASHSCOPE_API_KEY`。

### 清单

| # | 验证项 | 怎么做 | 通过标准 | 对应步骤 |
|---|---|---|---|---|
| 1 | AudioWorklet 全链路 | `./scripts/probe_worklet.sh`，探针页点「开始采集」 | 探针页三项全绿（`init` 收到 / `frames` 递增 / `chunk` 递增）**且**后端日志出现 `RECV audio_chunk ... bytes=1280` | Task 2 Step 5 |
| 2 | ASR delta 是否下发 | 去掉 `--use-fake-device-for-media-stream`，真麦克风说一句完整的话 | 日志出现 `conversation.item.input_audio_transcription.delta`；底部回显逐字增长 | Task 3 Step 2–3 |
| 3 | 训练页端到端 | 从首页点进案例，按 `scripts/qa_manual.md` 第 2/4/5/6 节逐条过 | 见该文件清单 | Task 13 Step 5、Task 15 Step 5 |
| 4 | 真机手感 | `scripts/qa_manual.md` 的「真机」表格 | 回声 / 判停手感 / 半双工切换 / 标签手感 / HTTPS | Task 15 Step 5 |

### 验证通过后要做的收尾（⛔ 尚未执行）

- **Task 15 Step 1：删探针。** 被上表 1、2 阻塞 —— 探针页与 `probe_worklet.sh` 正是这两项
  唯一的验证手段，验证完成前不能删。删完记得同时移除 `backend/main.py` 的
  `/probe-worklet.html` 路由。
- 用真机观测结果补 `docs/reference/asr-delta-verification.md` 的「真机抽验步骤」小节
  （当前结论基于官方协议文档，已足够支撑开发；真机抽验仍建议做一次）。

### 已知的残留风险（不阻塞验证）

- `js/pages/training.js` 是页面级模块，`init()` 在导入时即执行，**没有自动化测试**；
  它的接线（WS 分流、门控、未读角标）只由手工清单覆盖。
- `case_loader.py` 仍在解析 `EvaluatorRule` / `evaluator_rules`，**没有任何消费方**，
  属待清理的残留。
