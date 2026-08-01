// 字幕区组件
export class TranscriptPanel {
  constructor() {
    this.entries = [];
    this.maxVisible = 2;
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "transcript-panel";
    el.innerHTML = `<div class="transcript-panel__list"></div>`;
    return el;
  }

  add(role, text, round) {
    this.entries.push({ role, text, round });
    const $list = this.element.querySelector(".transcript-panel__list");
    const $entry = document.createElement("div");
    $entry.className = `transcript-entry transcript-entry--${role}`;
    const roleLabel = { consumer: "消费者", operator: "经营者", mediator: "调解员" }[role] || role;
    $entry.innerHTML = `<span class="transcript-entry__role">[${roleLabel}]</span> ${escapeHtml(text)}`;
    $list.appendChild($entry);

    // 限制可见数量
    while ($list.children.length > this.maxVisible) {
      $list.removeChild($list.firstChild);
    }
    $list.scrollTop = $list.scrollHeight;
  }
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
