// 音频录制 + 播放管理
export class AudioManager {
  constructor() {
    this.mediaRecorder = null;
    this.audioContext = null;
    this.recordedChunks = [];
    this.playbackContext = null;
    this.onAudioChunk = null;  // (base64Audio) => void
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
    source.start();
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
