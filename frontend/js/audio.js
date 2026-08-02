// 音频录制 + 播放管理
export class AudioManager {
  constructor() {
    this.mediaRecorder = null;
    this.audioContext = null;
    this.recordedChunks = [];
    this.playbackContext = null;
    this.onAudioChunk = null;  // (base64Audio) => void
    // 跟踪正在播放的所有 AudioBufferSourceNode,用于切 NPC 时立即停止
    this._activeSources = [];
    this._isMuted = false;  // 切换 NPC 期间临时静音
  }

  async requestMicPermission() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: 16000,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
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

    // 使用 AudioContext 采集 16kHz PCM
    if (!this.audioContext) {
      this.audioContext = new AudioContext({ sampleRate: 16000 });
    }
    const source = this.audioContext.createMediaStreamSource(stream);
    const processor = this.audioContext.createScriptProcessor(4096, 1, 1);
    source.connect(processor);
    processor.connect(this.audioContext.destination);

    this._processor = processor;
    this._source = source;
    this._stream = stream;

    processor.onaudioprocess = (e) => {
      const inputData = e.inputBuffer.getChannelData(0);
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
    // 跟踪 source,用于 stopAllAudio() 时立刻切断
    this._activeSources.push(source);
    source.onended = () => {
      const idx = this._activeSources.indexOf(source);
      if (idx >= 0) this._activeSources.splice(idx, 1);
    };
    source.start();
  }

  /** 立即停止所有正在播放的音频(切换 NPC / 打断时调用)。*/
  stopAllAudio() {
    for (const src of this._activeSources) {
      try { src.stop(); } catch { /* 已经停了 */ }
    }
    this._activeSources = [];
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
