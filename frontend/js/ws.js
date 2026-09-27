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
    const url = `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws/${this.sessionId}`;
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      this.reconnectAttempts = 0;
      console.log("WS connected");
    };
    this.ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        this._dispatch(msg);
      } catch (err) {
        console.error("WS parse error:", err);
      }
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
    handlers.forEach(h => h(msg));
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
