// WebSocket 客户端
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
      session_ended: [],
      error: [],
    };
    this.reconnectAttempts = 0;
    this.maxReconnect = 3;
  }

  connect() {
    // [server-dev 补丁] 子路径部署兼容:WS 前缀同样从页面路径推导(根部署得到空串)
    const base = (window.location.pathname || "/").replace(/[^/]*$/, "").replace(/\/$/, "");
    const url = `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}${base}/ws/${this.sessionId}`;
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      this.reconnectAttempts = 0;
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
      this._dispatch(msg);
    };
    this.ws.onerror = (e) => console.error("WS error:", e);
    this.ws.onclose = () => {
      console.log("WS closed");
      this._attemptReconnect();
    };
  }

  _attemptReconnect() {
    if (this.reconnectAttempts >= this.maxReconnect) {
      this._dispatch({ type: "error", message: "WebSocket 重连失败" });
      return;
    }
    const delay = Math.pow(2, this.reconnectAttempts) * 1000;
    this.reconnectAttempts++;
    setTimeout(() => this.connect(), delay);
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

  send(data) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    } else {
      console.warn("WS not open, dropping message:", data);
    }
  }

  close() {
    if (this.ws) this.ws.close();
  }
}
