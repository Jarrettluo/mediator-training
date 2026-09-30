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

  /** 确保 AudioContext 存在且处于 running。
   *
   * iOS Safari 上若不在用户手势同步段里创建，context 会停在 suspended
   * 导致无声。在「开始谈话」手势里调用可一次到位；其余场景异步兜底。
   */
  async ensureRunning() {
    if (!this._ctx) {
      this._ctx = new AudioContext({ sampleRate: this.sampleRate });
      this._nextPlayTime = 0;
    }
    if (this._ctx.state === "suspended") {
      try {
        await this._ctx.resume();
      } catch (e) {
        console.error("[player] resume failed:", e);
      }
    }
  }

  /** 释放 AudioContext(页面卸载/结束会话时),避免连接泄漏。 */
  async close() {
    this.stopAllAudio();
    if (this._ctx) {
      try {
        await this._ctx.close();
      } catch (e) {
        console.error("[player] close failed:", e);
      }
      this._ctx = null;
    }
  }

  playAudio(base64Audio) {
    if (this._isMuted) return;
    // 不 await:同步段先建好 ctx,resume 异步生效,不阻塞后续调度
    this.ensureRunning();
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
