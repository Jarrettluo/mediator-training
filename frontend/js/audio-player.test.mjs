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

test("ensureRunning resumes a suspended context", async () => {
  const p = new AudioPlayer();
  let resumed = false;
  p._ctx = { state: "suspended", resume: async () => { resumed = true; } };
  await p.ensureRunning();
  assert.equal(resumed, true);
});

test("close stops audio and drops the context", async () => {
  const p = new AudioPlayer();
  let closed = false;
  p._ctx = { state: "running", currentTime: 0, close: async () => { closed = true; } };
  await p.close();
  assert.equal(p._ctx, null);
  assert.equal(closed, true);
});
