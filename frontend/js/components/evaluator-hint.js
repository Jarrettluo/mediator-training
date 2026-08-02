// 评委提示条
export class EvaluatorHintBar {
  constructor() {
    this.hints = [];
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "evaluator-hint";
    el.innerHTML = '<div class="evaluator-hint__content">评委正在观察本轮调解</div>';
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
    this.element.querySelector(".evaluator-hint__content").textContent = latest.message;
    this.element.dataset.severity = latest.severity;
  }
}
