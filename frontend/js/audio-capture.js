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
