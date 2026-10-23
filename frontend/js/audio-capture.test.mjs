import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./audio-capture.js", import.meta.url), "utf8");
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const { StreamResampler, ChunkAggregator, floatToPCM16, AudioCapture } = await import(moduleUrl);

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

// ---- AudioCapture 的门控与消息分派 ----
//
// start() 需要真实 AudioContext / AudioWorklet / getUserMedia，单测起不来。
// 但 constructor 不碰任何 DOM，_onWorkletMessage 只依赖 _resampler/_aggregator，
// 所以直接注入这两者即可把"工作线程发来一条 pcm"这件事完整复现 ——
// 而半双工门控（防 NPC 听见自己）恰好就发生在这个函数里，值得钉住。

/** 造一个已就绪的 capture（直通重采样，避免测试里再算一遍比值）。 */
function primed(targetMs = 40) {
  const cap = new AudioCapture();
  cap._resampler = new StreamResampler(16000, 16000);
  cap._aggregator = new ChunkAggregator(16000, targetMs);
  const chunks = [];
  const diags = [];
  const states = [];
  cap.onChunk = (c) => chunks.push(c);
  cap.onDiag = (d) => diags.push(d);
  cap.onStateChange = (s) => states.push(s);
  return { cap, chunks, diags, states };
}

const pcmMsg = (n) => ({ type: "pcm", pcm: ramp(n) });

test("攒够一块就交出一个 16bit PCM 字节流", () => {
  const { cap, chunks } = primed();
  cap._onWorkletMessage(pcmMsg(640)); // 40ms @16k
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].length, 640 * 2);
});

test("暂停时工作线程送来的 pcm 一律丢弃（半双工门控）", () => {
  const { cap, chunks } = primed();
  cap.setPaused(true);
  cap._onWorkletMessage(pcmMsg(640));
  assert.equal(chunks.length, 0);
});

test("暂停会清掉残余缓冲，恢复后不会把暂停前的样本拼进来", () => {
  const { cap, chunks } = primed();
  cap._onWorkletMessage(pcmMsg(400));
  assert.equal(cap._aggregator.pending, 400);

  cap.setPaused(true);
  assert.equal(cap._aggregator.pending, 0, "暂停应当 flush 聚合器");

  cap.setPaused(false);
  cap._onWorkletMessage(pcmMsg(300));
  // 没有 flush 的话 400+300=700 ≥ 640 会立刻吐出一块，把停顿前后的音频缝在一起
  assert.equal(chunks.length, 0);

  cap._onWorkletMessage(pcmMsg(340));
  assert.equal(chunks.length, 1);
});

test("diag / init 走 onDiag，且不受暂停影响（诊断不该被门控吞掉）", () => {
  const { cap, chunks, diags } = primed();
  cap.setPaused(true);
  cap._onWorkletMessage({ type: "init", sampleRate: 48000 });
  cap._onWorkletMessage({ type: "diag", frames: 100, rms: 0.02 });
  assert.deepEqual(diags.map((d) => d.type), ["init", "diag"]);
  assert.equal(chunks.length, 0);
});

test("setPaused 只在状态真变化时通知一次", () => {
  const { cap, states } = primed();
  cap.setPaused(true);
  cap.setPaused(true);
  cap.setPaused(false);
  assert.deepEqual(states, ["paused", "running"]);
});

test("stop() 之后仍有 in-flight 的 pcm 到达也不会抛错", () => {
  const { cap, chunks } = primed();
  cap._resampler = null; // stop() 会清掉这两个
  cap._aggregator = null;
  assert.doesNotThrow(() => cap._onWorkletMessage(pcmMsg(640)));
  assert.equal(chunks.length, 0);
});

test("micInfo() 未启动时返回安全默认（诊断上报不因缺 stream 崩溃）", () => {
  const cap = new AudioCapture();
  const info = cap.micInfo();
  assert.equal(info.sampleRate, null);
  assert.equal(info.echoCancellation, null);
  assert.equal(info.noiseSuppression, null);
  assert.equal(info.autoGainControl, null);
});
