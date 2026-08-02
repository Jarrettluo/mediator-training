// Push-to-Talk 按钮
export class PTTButton {
  constructor({ onStart, onStop, autoStopMs = 60000 }) {
    this.onStart = onStart;
    this.onStop = onStop;
    this.autoStopMs = autoStopMs;
    this.recording = false;
    this._timer = null;
    this.element = this._render();
    this._bind();
  }

  _render() {
    const el = document.createElement("button");
    el.className = "ptt-btn";
    el.type = "button";
    el.setAttribute("aria-label", "按住说话");
    el.innerHTML = `
      <div class="ptt-btn__icon" aria-hidden="true"><i class="fa-solid fa-microphone"></i></div>
      <div class="ptt-btn__label">按住说话</div>
    `;
    return el;
  }

  _bind() {
    const start = (e) => {
      e.preventDefault();
      if (this.recording) return;
      // 先变视觉,再调 onStart;如果 onStart 失败(权限拒绝),catch 会调 stop()
      this.recording = true;
      this.element.classList.add("ptt-btn--recording");
      this._setLabel("松开结束", "正在录音，松开结束");
      if (navigator.vibrate) navigator.vibrate(50);
      try {
        const result = this.onStart && this.onStart();
        if (result && typeof result.catch === "function") {
          result.catch(() => this.stop());
        }
      } catch {
        this.stop();
      }
      this._timer = setTimeout(() => this.stop(), this.autoStopMs);
    };
    const stop = (e) => {
      if (e) e.preventDefault();
      if (!this.recording) return;
      this.stop();
    };
    this.element.addEventListener("touchstart", start, { passive: false });
    this.element.addEventListener("mousedown", start);
    this.element.addEventListener("touchend", stop, { passive: false });
    this.element.addEventListener("mouseup", stop);
    this.element.addEventListener("mouseleave", stop);
    // 点击/双击不应误触
    this.element.addEventListener("click", (e) => e.preventDefault());
  }

  _setLabel(text, ariaLabel) {
    const $label = this.element.querySelector(".ptt-btn__label");
    if ($label) $label.textContent = text;
    this.element.setAttribute("aria-label", ariaLabel);
  }

  stop() {
    if (!this.recording) return;
    this.recording = false;
    this.element.classList.remove("ptt-btn--recording");
    this._setLabel("按住说话", "按住说话");
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this.onStop && this.onStop();
  }

  setDisabled(disabled) {
    this.element.disabled = disabled;
    this.element.classList.toggle("ptt-btn--disabled", disabled);
  }
}
