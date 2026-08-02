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
      this.audioContext = new AudioContext({ sampleRate: 16000 });
    }
    const source = this.audioContext.createMediaStreamSource(stream);
    const processor = this.audioContext.createScriptProcessor(4096, 1, 1);
    source.connect(processor);

    // !!!关键!!! 用一个 gain=0 的节点作为 sink,让 ScriptProcessor 能持续触发
    // onaudioprocess,但不会把麦克风输入送进扬声器造成回声反馈
    const silentSink = this.audioContext.createGain();
    silentSink.gain.value = 0;
    processor.connect(silentSink);
    // silentSink 不再连 destination —— 它是个"断开"的逻辑节点

    this._processor = processor;
    this._source = source;
    this._stream = stream;
    this._silentSink = silentSink;
    this._recordingStartAt = performance.now();

    processor.onaudioprocess = (e) => {
      const inputData = e.inputBuffer.getChannelData(0);

      // --- 回声抑制:NPC 在播音期间丢弃麦克风数据 ---
      if (this._echoSuppression) {
        if (this._activeSources.length > 0) {
          this._lastPlaybackEndAt = performance.now();
          return;
        }
        // NPC 停止后 500ms 内的残余回声仍可能混入,继续抑制
        if (performance.now() - this._lastPlaybackEndAt < 500) {
          return;
        }
        // 切换 NPC 期间 _isMuted=true,丢弃一切
        if (this._isMuted) return;
      } else {
        // --- 噪声门(耳机模式):低能量音频视为回声/底噪,丢弃 ---
        let energy = 0;
        for (let i = 0; i < inputData.length; i++) energy += Math.abs(inputData[i]);
        energy /= inputData.length;
        if (energy < this._noiseGateThreshold) return;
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

    const source = this.playbackContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.playbackContext.destination);
    this._activeSources.push(source);
    source.onended = () => {
      const idx = this._activeSources.indexOf(source);
      if (idx >= 0) this._activeSources.splice(idx, 1);
      // 没有 source 在播了,记录结束时间用于 500ms 余音抑制
      if (this._activeSources.length === 0) {
        this._lastPlaybackEndAt = performance.now();
      }
    };
    source.start();
  }

  /** 立即停止所有正在播放的音频(切换 NPC / 打断时调用)。*/
  stopAllAudio() {
    for (const src of this._activeSources) {
      try { src.stop(); } catch { /* 已经停了 */ }
    }
    this._activeSources = [];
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

export function pcmBytesToBase64(uint8Array) {
  let binary = "";
  for (let i = 0; i < uint8Array.length; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  return btoa(binary);
}