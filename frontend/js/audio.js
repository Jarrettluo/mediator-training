// 音频录制 + 播放管理
//
// 设计要点(参考 TriTalkWithRealTime):
// 1. 录制与播放使用不同的 AudioContext(录制 16kHz / 播放 24kHz)
// 2. ScriptProcessor 必须连到一个静默 sink 才能持续触发 onaudioprocess;
//    绝对不能接到 destination,否则麦克风输入直接进扬声器,瞬间回声反馈
// 3. 回声抑制:NPC 在播音期间(以及结束后 500ms 余音),麦克风静音不发送
// 4. 噪声门(可选,耳机模式):低于能量阈值的音频视为回声,丢弃
export class AudioManager {
  constructor() {
    this.mediaRecorder = null;
    this.audioContext = null;
    this.recordedChunks = [];
    this.playbackContext = null;
    this.onAudioChunk = null;  // (base64Audio) => void
    // 跟踪正在播放的所有 AudioBufferSourceNode,用于切 NPC 时立即停止 + 回声抑制判定
    this._activeSources = [];
    this._isMuted = false;  // 切换 NPC 期间临时静音
    this._lastPlaybackEndAt = 0;  // performance.now() 时间戳,用于 500ms 余音抑制
    // 模式: true = 回声抑制(扬声器外放,默认); false = 噪声门(耳机模式)
    this._echoSuppression = true;
    this._noiseGateThreshold = 0.01;  // 耳机模式下的能量阈值
  }

  setEchoSuppression(enabled) {
    this._echoSuppression = enabled;
  }

  async requestMicPermission() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: 16000,
          channelCount: 1,
          // 即使开了浏览器 AEC,我们仍做应用层抑制,作为兜底
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,  // 关掉 AGC,避免麦克风把回声放大
        },
      });
      return stream;
    } catch (err) {
      throw new Error("麦克风权限被拒绝: " + err.message);
    }
  }

  async startRecording() {
    const stream = await this.requestMicPermission();
    this.recordedChunks = [];

    if (!this.audioContext) {
      try {
        this.audioContext = new AudioContext({ sampleRate: 16000 });
      } catch {
        // 设备不支持 16kHz(如某些手机),回退到原生采样率 + 下采样
        this.audioContext = new AudioContext();
      }
    }
    const actualSampleRate = this.audioContext.sampleRate;
    const needsDownsample = actualSampleRate !== 16000;

    const source = this.audioContext.createMediaStreamSource(stream);
    const processor = this.audioContext.createScriptProcessor(4096, 1, 1);
    source.connect(processor);

    // !!!关键!!! 用一个 gain=0 的节点作为 sink,让 ScriptProcessor 能持续触发
    // onaudioprocess,但不会把麦克风输入送进扬声器造成回声反馈
    const silentSink = this.audioContext.createGain();
    silentSink.gain.value = 0;
    processor.connect(silentSink);

    this._processor = processor;
    this._source = source;
    this._stream = stream;
    this._silentSink = silentSink;
    this._recordingStartAt = performance.now();
    this._actualSampleRate = actualSampleRate;

    processor.onaudioprocess = (e) => {
      let inputData = e.inputBuffer.getChannelData(0);

      // --- 回声抑制:NPC 在播音期间丢弃麦克风数据 ---
      if (this._echoSuppression) {
        if (this._activeSources.length > 0) {
          this._lastPlaybackEndAt = performance.now();
          return;
        }
        if (performance.now() - this._lastPlaybackEndAt < 500) {
          return;
        }
        if (this._isMuted) return;
      } else {
        // --- 噪声门(耳机模式) ---
        let energy = 0;
        for (let i = 0; i < inputData.length; i++) energy += Math.abs(inputData[i]);
        energy /= inputData.length;
        if (energy < this._noiseGateThreshold) return;
      }

      // 下采样到 16kHz(如果设备采样率不是 16kHz)
      if (needsDownsample) {
        inputData = downsampleTo16k(inputData, actualSampleRate);
      }

      const pcm16 = floatToPCM16(inputData);
      if (this.onAudioChunk) {
        this.onAudioChunk(pcm16);
      }
    };
  }

  stopRecording() {
    if (this._processor) {
      this._processor.disconnect();
      this._processor = null;
    }
    if (this._source) {
      this._source.disconnect();
      this._source = null;
    }
    if (this._silentSink) {
      this._silentSink.disconnect();
      this._silentSink = null;
    }
    if (this._stream) {
      this._stream.getTracks().forEach(t => t.stop());
      this._stream = null;
    }
  }

  async playAudio(base64Audio, sampleRate = 24000) {
    // 静音期间丢弃所有音频(切换 NPC 时,旧 NPC 的尾巴片段会被丢掉)
    if (this._isMuted) return;
    if (!this.playbackContext) {
      this.playbackContext = new AudioContext({ sampleRate });
      this._nextPlayTime = 0;  // 下一个 chunk 的播放起始时间(AudioContext.currentTime 单位)
    }
    const binary = atob(base64Audio);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    // 解码 16bit PCM
    const samples = bytes.length / 2;
    const audioBuffer = this.playbackContext.createBuffer(1, samples, sampleRate);
    const channel = audioBuffer.getChannelData(0);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples; i++) {
      channel[i] = view.getInt16(i * 2, true) / 32768;
    }

    // 关键:用 nextPlayTime 游标串行调度。
    // 不传 when 就 start() 等于从 currentTime 起播,多个 chunk 同时并发 → 叠音。
    const now = this.playbackContext.currentTime;
    const startAt = Math.max(now, this._nextPlayTime);
    const endAt = startAt + audioBuffer.duration;
    // 调试日志:检测 now > nextPlayTime 的情况(意味着游标已落后,可能产生拼接缝/叠音)
    if (window.__FE_AUDIO_DEBUG && startAt > now + 0.05) {
      console.warn(`[FE audio] playAudio scheduled late: now=${now.toFixed(3)} startAt=${startAt.toFixed(3)} (Δ=${(startAt - now).toFixed(3)}s)`);
    }

    const source = this.playbackContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.playbackContext.destination);
    this._activeSources.push(source);
    source.onended = () => {
      const idx = this._activeSources.indexOf(source);
      if (idx >= 0) this._activeSources.splice(idx, 1);
      if (this._activeSources.length === 0) {
        // 所有已调度的 chunk 都播完了,记录结束时间用于 500ms 余音抑制
        this._lastPlaybackEndAt = performance.now();
      }
    };
    source.start(startAt);
    // 推进游标:下一 chunk 紧接本次 chunk 结束
    this._nextPlayTime = endAt;
  }

  /** 立即停止所有正在播放的音频(切换 NPC / 打断时调用)。*/
  stopAllAudio() {
    for (const src of this._activeSources) {
      try { src.stop(); } catch { /* 已经停了 */ }
    }
    this._activeSources = [];
    // 重置播放游标,否则下次播放会试图在"过去"调度
    if (this.playbackContext) this._nextPlayTime = this.playbackContext.currentTime;
    this._lastPlaybackEndAt = performance.now();
  }

  /** 临时静音/解除静音。muted=true 时 playAudio 直接丢弃,用于切换 NPC 的过渡。*/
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