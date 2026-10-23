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

/**
 * [server-dev 补丁] 子路径部署兼容:把根路径 worklet URL 解析到页面挂载前缀下。
 * 只在 start() 里调用,constructor 保持纯净(前端单测在无 DOM 环境直接 new,
 * 且模块以 data: URL 导入,不能引外部依赖)。
 */
function resolveWorkletUrl(url) {
  if (!url || !url.startsWith("/")) return url;
  const base = (window.location.pathname || "/").replace(/[^/]*$/, "").replace(/\/$/, "");
  return base + url;
}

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

    await this._ctx.audioWorklet.addModule(resolveWorkletUrl(this.workletUrl));

    this._stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        // 2026-10-23 弱麦调优:开自动增益(此前 false)。安卓微信内置浏览器的麦克风电平
        // 普遍偏低,不开 AGC 时上游 VAD 只能把断续的碎片当一句话,导致大量半句截断;
        // iOS 的音频栈默认增益已足够,开着无副作用。
        autoGainControl: true,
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

  /** 采集实况（诊断上报用）：采样率 + 浏览器实际生效的音频处理参数。 */
  micInfo() {
    const track = this._stream ? this._stream.getAudioTracks()[0] : null;
    let s = null;
    try {
      s = track ? track.getSettings() : null;
    } catch (_) {
      s = null; // 个别浏览器未实现 getSettings
    }
    return {
      sampleRate: this.sampleRate,
      echoCancellation: s ? s.echoCancellation : null,
      noiseSuppression: s ? s.noiseSuppression : null,
      autoGainControl: s ? s.autoGainControl : null,
    };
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
