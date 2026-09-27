import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./test-helpers/dom.mjs";

// ws.js 在 connect() 里读 window.location 并 new WebSocket，两者都得先打桩
globalThis.window = { location: { protocol: "http:", host: "localhost:8000" } };
let lastSocket = null;
globalThis.WebSocket = class {
  static OPEN = 1;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    lastSocket = this;
  }
  send(data) { this.sent.push(data); }
  close() { this.readyState = 3; }
};

const { TrainingWS } = await loadModule(new URL("./ws.js", import.meta.url));

/** 建一个已 connect() 的实例，连同它底下那个假 socket。 */
function connected() {
  const ws = new TrainingWS("sess_test");
  ws.connect();
  return { ws, socket: lastSocket };
}

/** 收集 fn 执行期间 console.error 的输出（错误路径的断言要看文案）。 */
function captureErrors(fn) {
  const original = console.error;
  const seen = [];
  console.error = (...args) => seen.push(args.map(String).join(" "));
  try {
    fn();
  } finally {
    console.error = original;
  }
  return seen;
}

function push(socket, obj) {
  socket.onmessage({ data: typeof obj === "string" ? obj : JSON.stringify(obj) });
}

test("connect() 在 http 下用 ws: 协议连到 /ws/<sessionId>", () => {
  const { socket } = connected();
  assert.equal(socket.url, "ws://localhost:8000/ws/sess_test");
});

test("合法消息分发给对应 type 的 handler，并带上完整 payload", () => {
  const { ws, socket } = connected();
  const got = [];
  ws.on("transcript", (m) => got.push(m.text));
  push(socket, { type: "transcript", text: "你好", npc: "consumer" });
  assert.deepEqual(got, ["你好"]);
});

test("非法 JSON 报 parse error，且连接仍可继续收消息", () => {
  const { ws, socket } = connected();
  const got = [];
  ws.on("transcript", (m) => got.push(m.text));

  const errs = captureErrors(() => push(socket, "{ 这显然不是 JSON"));
  assert.equal(errs.length, 1);
  assert.match(errs[0], /WS parse error/);

  push(socket, { type: "transcript", text: "仍然可用" });
  assert.deepEqual(got, ["仍然可用"]);
});

test("handler 抛错不再被伪装成 parse error，且错误信息带事件类型", () => {
  const { ws, socket } = connected();
  ws.on("transcript", () => {
    throw new TypeError("bogus is not a function");
  });

  const errs = captureErrors(() => push(socket, { type: "transcript" }));
  assert.equal(errs.length, 1);
  // 这是本文件存在的核心理由：以前这条会被打成 "WS parse error"
  assert.doesNotMatch(errs[0], /parse error/);
  assert.match(errs[0], /handler error/);
  assert.match(errs[0], /type=transcript/);
  assert.match(errs[0], /bogus is not a function/);
});

test("同一个事件挂多个 handler 时，一个抛错不影响其余", () => {
  const { ws, socket } = connected();
  const got = [];
  ws.on("audio_chunk", () => {
    throw new Error("第一个炸了");
  });
  ws.on("audio_chunk", (m) => got.push(m.data));

  captureErrors(() => push(socket, { type: "audio_chunk", data: "AAA" }));
  // training.js 给 audio_chunk 挂了"建占位气泡"和"播放"，前者炸掉不该让后者失声
  assert.deepEqual(got, ["AAA"]);
});

test("未注册的 type（后端确实会发 pong）静默忽略", () => {
  const { ws, socket } = connected();
  const errs = captureErrors(() => push(socket, { type: "pong" }));
  assert.equal(errs.length, 0);
});

test("send() 在连接未就绪时丢弃消息并告警", () => {
  const { ws } = connected();
  const warns = [];
  const original = console.warn;
  console.warn = (...a) => warns.push(a.map(String).join(" "));
  try {
    ws.send({ type: "audio_chunk" });
  } finally {
    console.warn = original;
  }
  assert.equal(warns.length, 1);
  assert.match(warns[0], /WS not open/);
});

test("send() 在连接就绪时原样发出 JSON", () => {
  const { ws, socket } = connected();
  socket.readyState = 1; // WebSocket.OPEN
  ws.send({ type: "activate_npc", npc: "operator" });
  assert.equal(socket.sent.length, 1);
  assert.deepEqual(JSON.parse(socket.sent[0]), { type: "activate_npc", npc: "operator" });
});

test("收到 session not found 后 onclose 不再重连", () => {
  const { ws, socket } = connected();
  push(socket, { type: "error", message: "session not found" });
  socket.onclose();
  // 没重连的标志：模块里 lastSocket 仍是同一只假 socket
  assert.equal(lastSocket, socket);
});

test("手动 close() 后 onclose 不再重连", () => {
  const { ws, socket } = connected();
  ws.close();
  socket.onclose();
  assert.equal(lastSocket, socket);
});

test("普通 onclose 仍会按退避重连（终态除外）", () => {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); return 0; }; // 立即触发，省去 1s 退避等待
  try {
    const { socket } = connected();
    const before = lastSocket;
    socket.onclose();
    assert.notEqual(before, lastSocket); // 生成了新 socket = 发生重连
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});
