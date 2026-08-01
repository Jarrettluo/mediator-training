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
    el.innerHTML = `
      <div class="ptt-btn__icon">🎤</div>
      <div class="ptt-btn__label">按住说话</div>
    `;
    return el;
  }

  _bind() {
    const start = (e) => {
      e.preventDefault();
      if (this.recording) return;
      this.recording = true;
      this.element.classList.add("ptt-btn--recording");
      if (navigator.vibrate) navigator.vibrate(50);
      this.onStart && this.onStart();
      this._timer = setTimeout(() => this.stop(), this.autoStopMs);
    };
    const stop = (e) => {
      e.preventDefault();
      if (!this.recording) return;
      this.stop();
    };
    this.element.addEventListener("touchstart", start, { passive: false });
    this.element.addEventListener("mousedown", start);
    this.element.addEventListener("touchend", stop, { passive: false });
    this.element.addEventListener("mouseup", stop);
    this.element.addEventListener("mouseleave", stop);
  }

  stop() {
    if (!this.recording) return;
    this.recording = false;
    this.element.classList.remove("ptt-btn--recording");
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
