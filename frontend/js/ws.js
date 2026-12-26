// WebSocket 客户端 —— 断线快速失败，不自动重连。
//
// 任何「连接中断」只向上派发一次 {type:"error"} 终端态，由 training.js
// 冻结上传/播放并引导回首页。手动 close() 或后端确认「session not found」
// 时不派发（正常收尾）。
export class TrainingWS {
  constructor(sessionId) {
    this.sessionId = sessionId;
    this.ws = null;
    this.handlers = {
      session_started: [],
      npc_activated: [],
      npc_stop_audio: [],
      npc_response_started: [],
      npc_response_done: [],
      transcript: [],
      transcript_delta: [],
      audio_chunk: [],
      route_decision: [],
      session_ended: [],
      error: [],
    };
    this._closed = false;        // 主动 close() 或会话已不存在 → onclose 不再派发终端态
    this._terminalSent = false;  // 连接中断终端态只派发一次
  }

  connect() {
    if (this._closed) return; // 终态：不再发起连接
    const base = (window.location.pathname || "/").replace(/[^/]*$/, "").replace(/\/$/, "");
    const url = `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}${base}/ws/${this.sessionId}`;
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      console.log("WS connected");
    };
    this.ws.onmessage = (e) => {
      // 解析失败与 handler 失败**必须分开报告**。以前两者共用一个 catch，
      // 于是真实的 handler bug（例如某个 DOM API 不存在）会被打成
      // "WS parse error"，排查时一路往协议/编码上找，完全被带偏。
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        console.error("WS parse error:", err, "raw:", e.data);
        return;
      }
      // 会话已不存在（结束 / 服务器重启丢会话）：终态，走 error 派发一次
      if (msg.type === "error" && msg.message === "session not found") {
        this._closed = true;
      }
      this._dispatch(msg);
    };
    this.ws.onerror = (e) => console.error("WS error:", e);
    this.ws.onclose = () => {
      if (this._closed) return; // 主动收尾，不告警
      console.log("WS closed");
      this._emitTerminal();
    };
  }

  _emitTerminal() {
    if (this._terminalSent) return;
    this._terminalSent = true;
    this._dispatch({ type: "error", message: "连接中断" });
  }

  _dispatch(msg) {
    const handlers = this.handlers[msg.type] || [];
    // 逐个隔离：一个 handler 抛错不该让同事件的其他 handler 收不到消息
    // （音频流的 audio_chunk 就挂着"建占位气泡"和"播放"两个 handler，
    //  前者炸掉会导致后者永远不播）。
    handlers.forEach((h) => {
      try {
        h(msg);
      } catch (err) {
        console.error(`WS handler error (type=${msg.type}):`, err);
      }
    });
  }

  on(event, handler) {
    if (this.handlers[event]) {
      this.handlers[event].push(handler);
    }
  }

  isOpen() {
    return !!(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  send(data) {
    if (this.isOpen()) {
      this.ws.send(JSON.stringify(data));
    } else {
      console.warn("WS not open, dropping message:", data);
    }
  }

  close() {
    this._closed = true; // 主动关闭后不派发终端态
    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {
        console.warn("WS close error:", e);
      }
    }
  }
}