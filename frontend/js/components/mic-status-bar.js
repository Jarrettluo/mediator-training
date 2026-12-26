// 底部区域：ASR 回显 + 麦克风状态条
export class MicStatusBar {
  constructor() {
    this._speakName = "";
    this._paused = false;
    // 自动路由：不再「对某人说」——调解员随便说，系统判该谁说
    this._autoRoute = false;
    this.element = this._render();
    this._renderLabel();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "mic-bar";
    el.dataset.role = "consumer";

    const echo = document.createElement("div");
    echo.className = "asr-echo";
    echo.textContent = "等待调解员发言…";

    const row = document.createElement("div");
    row.className = "mic-bar__row";
    const waves = document.createElement("span");
    waves.className = "mic-bar__waves";
    for (let i = 0; i < 3; i++) {
      const b = document.createElement("i");
      waves.appendChild(b);
    }
    const label = document.createElement("span");
    label.className = "mic-bar__label";
    row.append(waves, label);

    el.append(echo, row);
    return el;
  }

  _renderLabel() {
    const label = this.element.querySelector(".mic-bar__label");
    if (!label) return;
    if (this._paused) {
      label.textContent = "对方正在说话…";
      return;
    }
    if (this._autoRoute) {
      label.textContent = "正在听你说";
      return;
    }
    label.textContent = this._speakName ? `正在对${this._speakName}说` : "准备开始";
  }

  setAutoRoute(flag) {
    this._autoRoute = !!flag;
    this._renderLabel();
  }

  setActive(npcId, speakName) {
    this.element.dataset.role = npcId;
    this._speakName = speakName || "";
    this._renderLabel();
  }

  setEcho(text) {
    const echo = this.element.querySelector(".asr-echo");
    echo.textContent = text || "";
    echo.classList.add("asr-echo--active");
  }

  setEchoIdle() {
    const echo = this.element.querySelector(".asr-echo");
    echo.textContent = "等待调解员发言…";
    echo.classList.remove("asr-echo--active");
  }

  setPaused(paused) {
    this._paused = !!paused;
    this.element.classList.toggle("mic-bar--paused", this._paused);
    this._renderLabel();
  }
}
