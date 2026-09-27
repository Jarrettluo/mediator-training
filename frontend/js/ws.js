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
    // 终态标记：手动 close() 或收到「session not found」后置真，onclose 不再重连。
    // 否则已结束/过期的会话页会无限重连刷日志（onopen 每次都清空计数，退避上限形同虚设）。
    this._closed = false;
  }

  connect() {
    if (this._closed) return; // 终态：不再发起新连接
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
      // 会话已不存在（结束 / 服务器重启丢会话）：终态，不再重连
      if (msg.type === "error" && msg.message === "session not found") {
        this._closed = true;
      }
      this._dispatch(msg);
    };
    this.ws.onerror = (e) => console.error("WS error:", e);
    this.ws.onclose = () => {
      if (this._closed) return; // 终态不重连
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
    this._closed = true; // 主动关闭后不自动重连
    if (this.ws) this.ws.close();
  }
}
