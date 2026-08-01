// 评委提示条
export class EvaluatorHintBar {
  constructor() {
    this.hints = [];
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "evaluator-hint";
    el.innerHTML = `<div class="evaluator-hint__content">等待评委提示...</div>`;
    return el;
  }

  add(hint) {
    this.hints.push(hint);
    if (this.hints.length > 10) this.hints.shift();
    this._renderLatest();
  }

  _renderLatest() {
    if (this.hints.length === 0) return;
    const latest = this.hints[this.hints.length - 1];
    const $content = this.element.querySelector(".evaluator-hint__content");
    $content.textContent = `${severityIcon(latest.severity)} ${latest.message}`;
    this.element.dataset.severity = latest.severity;
  }
}

function severityIcon(s) {
  return { info: "ℹ", warn: "⚠", critical: "❗" }[s] || "•";
}
