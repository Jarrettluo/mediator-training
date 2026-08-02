// 字幕区组件
export class TranscriptPanel {
  constructor() {
    this.entries = [];
    this.maxVisible = 3;
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "transcript-panel";
    el.innerHTML = '<div class="transcript-panel__list" aria-live="polite"></div>';
    return el;
  }

  add(role, text, round) {
    this.entries.push({ role, text, round });
    const $list = this.element.querySelector(".transcript-panel__list");
    const $entry = document.createElement("div");
    const safeRole = ["consumer", "operator", "mediator"].includes(role) ? role : "mediator";
    const roleLabel = { consumer: "消费者", operator: "经营者", mediator: "调解员" }[safeRole];
    const $role = document.createElement("span");

    $entry.className = `transcript-entry transcript-entry--${safeRole}`;
    $role.className = "transcript-entry__role";
    $role.textContent = roleLabel;
    $entry.append($role, document.createTextNode(text || ""));
    $list.appendChild($entry);

    while ($list.children.length > this.maxVisible) {
      $list.removeChild($list.firstChild);
    }
    $list.scrollTop = $list.scrollHeight;
  }
}
