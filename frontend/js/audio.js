// 音频录制 + 播放管理
//
// 设计要点:
// 1. 录制用 MediaRecorder + decodeAudioData(PTT 批量模式):
//    - 不带 timeslice,start() 后整段录音编码到一个 Blob
//    - stop() 时 onstop 触发,把累积的 Blob 拼成一个完整的 WebM 容器,
//      decodeAudioData 一次性解码得到 PCM
//    - 这绕过了 AudioWorkletNode 在某些浏览器环境下不被调用的坑(以及
//      ScriptProcessorNode 已废弃、MediaRecorder streaming 的 fragment
//      解码问题)。MediaRecorder 走浏览器独立的 media capture 路径,
//      与 audio rendering 线程无关。
// 2. 时序保证:stopRecording() 返回 Promise,在 PCM 解码完成 + onAudioChunk
//    触发后才 resolve。training.js 必须 await 这步,再发 ptt_release,
//    否则后端会先收到 ptt_release 再收到 audio_chunk,顺序错乱 NPC 不响应。
// 3. 播放用 AudioContext(24kHz),串行调度避免叠音。
// 4. 回声抑制:NPC 在播音期间 + 结束后 500ms 内,新开 PTT 时直接拒绝
//    startRecording() — 比 per-chunk 抑制更稳。
// 5. AudioContext 创建 + resume 必须在 await getUserMedia 之前同步完成,
//    否则 decodeAudioData 会踩到 suspended 状态。
export class AudioManager {
  constructor() {
    this.audioContext = null;       // 用于 decodeAudioData(设备原生采样率)
    this.playbackContext = null;    // 用于播放 NPC 音频(24kHz)
    this.mediaRecorder = null;
    this.onAudioChunk = null;       // (pcm16 Uint8Array) => void
    this._stream = null;
    this._activeSources = [];
    this._isMuted = false;
    this._lastPlaybackEndAt = 0;
    this._sendChunks = 0;
    this._echoSuppression = true;
    // MediaRecorder 累积 buffer
    this._recordedBlobs = [];
    // 主动打断(NPC 切换 / PTT)时回调,供外部清理占位行等
    this._onAudioCut = null;
  }

  /** 设置音频被主动切断时的回调(用于清掉占位文本行)。*/
  setOnAudioCut(callback) {
    this._onAudioCut = callback;
  }

  setEchoSuppression(enabled) {
    this._echoSuppression = enabled;
  }

  async requestMicPermission() {
    try {
      // 不要指定 sampleRate:大多数移动浏览器不接受,会保持设备原生采样率
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
      });
      return stream;
    } catch (err) {
      throw new Error("麦克风权限被拒绝: " + err.message);
    }
  }

  async startRecording() {
    // !!! PTT 按下立即切断任何正在播放的 NPC 音频(对讲机模式)。
    // 调解员主动打断 NPC,必须立刻听不到对方声音,否则会录进 mic 形成回声 + 体验割裂。
    // 同时清掉余音抑制窗口,避免前 500ms 的帧被丢弃。
    this.stopAllAudio();
    this._lastPlaybackEndAt = 0;

    // AudioContext 创建 + resume 必须同步(在 await getUserMedia 之前)
    if (!this.audioContext) {
      this.audioContext = new AudioContext();
    }
    const stateBefore = this.audioContext.state;
    if (this.audioContext.state === "suspended") {
      this.audioContext.resume().catch((e) => {
        console.error("[FE audio] AudioContext.resume() failed:", e);
      });
    }
    console.log(
      `[FE audio] startRecording sync: state ${stateBefore} -> ${this.audioContext.state}, sampleRate=${this.audioContext.sampleRate} (NPC audio cut)`
    );

    const stream = await this.requestMicPermission();
    this._stream = stream;
    this._recordedBlobs = [];
    this._sendChunks = 0;

    if (stream.getAudioTracks().length > 0) {
      const track = stream.getAudioTracks()[0];
      console.log(
        `[FE audio] mic track settings: ${JSON.stringify(track.getSettings ? track.getSettings() : {})}`
      );
    }

    // mimeType 探测:Chrome/Firefox 用 webm/opus,Safari 用 mp4/aac
    const mimeCandidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4;codecs=mp4a.40.2",
      "audio/mp4",
    ];
    const mimeType = mimeCandidates.find((m) => {
      try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
    });
    console.log(`[FE audio] MediaRecorder mime=${mimeType || "(default)"}`);

    this.mediaRecorder = new MediaRecorder(
      stream,
      mimeType ? { mimeType } : undefined
    );

    this.mediaRecorder.ondataavailable = (event) => {
      if (!event.data || event.data.size === 0) return;
      this._recordedBlobs.push(event.data);
      console.log(
        `[FE audio] MediaRecorder chunk: size=${event.data.size} buffered=${this._recordedBlobs.length}`
      );
    };

    this.mediaRecorder.onerror = (event) => {
      console.error("[FE audio] MediaRecorder error:", event.error || event);
    };

    this.mediaRecorder.onstart = () => {
      console.log(
        `[FE audio] MediaRecorder started: state=${this.mediaRecorder.state}, mime=${this.mediaRecorder.mimeType}`
      );
    };

    // 不传 timeslice:stop() 时一次性给出完整编码流
    this.mediaRecorder.start();
  }

  /**
   * 停止录音 + 解码 + 触发 onAudioChunk。
   * 返回 Promise,在解码完成且 onAudioChunk 已调用后 resolve,
   * 保证 training.js 在 await 之后才发 ptt_release,顺序正确。
   */
  async stopRecording() {
    if (!this.mediaRecorder) {
      console.warn("[FE audio] stopRecording called with no active recorder");
      return;
    }
    const rec = this.mediaRecorder;
    const state = rec.state;
    console.log(
      `[FE audio] stopRecording: state=${state} buffered=${this._recordedBlobs.length} chunks`
    );

    if (state === "inactive") {
      return;
    }

    // 把 stop() 和后续处理串成 Promise 链
    await new Promise((resolve) => {
      rec.onstop = async () => {
        try {
          await this._processRecordedBlobs();
        } finally {
          resolve();
        }
      };
      try {
        rec.stop();
      } catch (e) {
        console.error("[FE audio] MediaRecorder.stop() threw:", e);
        resolve();
      }
    });

    // 清理
    this.mediaRecorder = null;
    if (this._stream) {
      this._stream.getTracks().forEach((t) => t.stop());
      this._stream = null;
    }
  }

  async _processRecordedBlobs() {
    if (this._recordedBlobs.length === 0) {
      console.warn("[FE audio] _processRecordedBlobs: nothing buffered");
      return;
    }
    const totalSize = this._recordedBlobs.reduce((s, b) => s + b.size, 0);
    console.log(
      `[FE audio] decoding recording: ${this._recordedBlobs.length} chunks, ${totalSize} bytes`
    );

    const mime = this.mediaRecorder ? this.mediaRecorder.mimeType : "audio/webm";
    const blob = new Blob(this._recordedBlobs, { type: mime });

    try {
      const arrayBuffer = await blob.arrayBuffer();
      const audioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);
      let channelData = audioBuffer.getChannelData(0);
      const origSR = audioBuffer.sampleRate;
      const origSamples = channelData.length;
      console.log(
        `[FE audio] decoded: ${origSamples} samples @ ${origSR}Hz, duration=${audioBuffer.duration.toFixed(2)}s`
      );

      if (origSR !== 16000) {
        channelData = downsampleTo16k(channelData, origSR);
        console.log(
          `[FE audio] downsampled to 16kHz: ${channelData.length} samples`
        );
      }
      const pcm16 = floatToPCM16(channelData);
      this._sendChunks++;
      console.log(
        `[FE audio] SEND #${this._sendChunks} bytes=${pcm16.length} (${pcm16.length / 2} samples)`
      );
      if (this.onAudioChunk) {
        this.onAudioChunk(pcm16);
      } else {
        console.warn(
          `[FE audio] PCM ready but onAudioChunk is null — dropped`
        );
      }
    } catch (err) {
      console.error(`[FE audio] decode failed:`, err);
    } finally {
      this._recordedBlobs = [];
    }
  }

  async playAudio(base64Audio, sampleRate = 24000) {
    if (this._isMuted) return;
    if (!this.playbackContext) {
      this.playbackContext = new AudioContext({ sampleRate });
      this._nextPlayTime = 0;
    }
    const binary = atob(base64Audio);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    const samples = bytes.length / 2;
    const audioBuffer = this.playbackContext.createBuffer(1, samples, sampleRate);
    const channel = audioBuffer.getChannelData(0);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples; i++) {
      channel[i] = view.getInt16(i * 2, true) / 32768;
    }

    const now = this.playbackContext.currentTime;
    const startAt = Math.max(now, this._nextPlayTime);
    const endAt = startAt + audioBuffer.duration;
    if (window.__FE_AUDIO_DEBUG && startAt > now + 0.05) {
      console.warn(
        `[FE audio] playAudio scheduled late: now=${now.toFixed(3)} startAt=${startAt.toFixed(3)}`
      );
    }

    const source = this.playbackContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.playbackContext.destination);
    this._activeSources.push(source);
    source.onended = () => {
      const idx = this._activeSources.indexOf(source);
      if (idx >= 0) this._activeSources.splice(idx, 1);
      if (this._activeSources.length === 0) {
        this._lastPlaybackEndAt = performance.now();
      }
    };
    source.start(startAt);
    this._nextPlayTime = endAt;
  }

  /** 立即停止所有正在播放的音频(切换 NPC / 打断)。*/
  stopAllAudio() {
    const hadActive = this._activeSources.length > 0;
    for (const src of this._activeSources) {
      try { src.stop(); } catch { /* already stopped */ }
    }
    this._activeSources = [];
    if (this.playbackContext) this._nextPlayTime = this.playbackContext.currentTime;
    this._lastPlaybackEndAt = performance.now();
    // 只在确实有声音被切断时通知外部,避免空切触发误清
    if (hadActive && this._onAudioCut) {
      try { this._onAudioCut(); } catch (e) { console.error("[FE audio] onAudioCut threw:", e); }
    }
  }

  /** 临时静音/解除静音。muted=true 时 playAudio 直接丢弃,用于切换 NPC。*/
  setMuted(muted) {
    if (muted) this.stopAllAudio();
    this._isMuted = muted;
  }
}

function floatToPCM16(float32Array) {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32Array.length; i++) {
    let s = Math.max(-1, Math.min(1, float32Array[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Uint8Array(buffer);
}

/** 把任意采样率的 Float32 数据降采样到 16kHz(取平均)。*/
function downsampleTo16k(buffer, inputRate) {
  if (inputRate === 16000) return buffer;
  const ratio = inputRate / 16000;
  const newLen = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLen);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < newLen) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function pcmBytesToBase64(uint8Array) {
  let binary = "";
  for (let i = 0; i < uint8Array.length; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  return btoa(binary);
}