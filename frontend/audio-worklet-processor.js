// AudioWorklet 处理器:把麦克风的 Float32 PCM 通过 port.postMessage 送到主线程。
//
// 为什么不用 ScriptProcessorNode / MediaRecorder:
//   - ScriptProcessorNode 已废弃,现代浏览器(尤其 iOS Safari)的 onaudioprocess
//     不再可靠触发
//   - MediaRecorder 输出的 Opus 编码块,只有第一块带 codec init 段,后续
//     fragment 用 decodeAudioData 会全部失败 (EncodingError)
//
// 这个 processor:
//   - 在 AudioWorkletGlobalScope 运行,不阻塞主线程
//   - 每 128 帧(浏览器默认 quantum)触发一次 process()
//   - 主线程拿到 Float32Array 后做 16kHz 重采样 + 转 PCM16 + base64 发给后端
//
// 关键陷阱:即使 numberOfOutputs: 0,process() 也必须被调用——浏览器是按图拉数据。
// 如果图断在 worklet 后面(没有 silent sink),某些浏览器会跳过 process()。
// 因此保留 numberOfOutputs: 1 + 写入静音 + silent sink。
class PCMCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._frames = 0;
    this._lastReport = 0;
    // 诊断:worklet 加载时通知主线程(即使没声音输入也至少跑一次)
    this.port.postMessage({ type: "init", sampleRate });
  }

  process(inputs, outputs) {
    this._frames++;

    // !!! 必须填 outputs,否则部分浏览器后续会停止调用 process() !!!
    // 这里写静音,因为我们的捕获不需要任何音频输出。
    const outCh = outputs[0] && outputs[0][0];
    if (outCh) {
      for (let i = 0; i < outCh.length; i++) outCh[i] = 0;
    }

    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;

    // 每 100 帧上报一次,确认 worklet 真的在跑
    if (this._frames - this._lastReport >= 100) {
      this._lastReport = this._frames;
      this.port.postMessage({
        type: "diag",
        frames: this._frames,
        rms: rmsOf(channel),
      });
    }

    // 必须 copy —— Float32Array 用 transferable 传走会断源数据
    const copy = new Float32Array(channel.length);
    copy.set(channel);
    this.port.postMessage({ type: "pcm", pcm: copy }, [copy.buffer]);
    return true;
  }
}

function rmsOf(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

registerProcessor("pcm-capture-processor", PCMCaptureProcessor);