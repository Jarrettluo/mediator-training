// 字幕区组件
export class TranscriptPanel {
  constructor() {
    this.entries = [];
    this.maxVisible = 6;
    this._suppressedRoles = new Set();
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "transcript-panel";
    el.innerHTML = '<div class="transcript-panel__list" aria-live="polite"></div>';
    return el;
  }

  _scrollToBottom() {
    const $list = this.element.querySelector(".transcript-panel__list");
    $list.scrollTop = $list.scrollHeight;
  }

  _trim() {
    const $list = this.element.querySelector(".transcript-panel__list");
    while ($list.children.length > this.maxVisible) {
      $list.removeChild($list.firstChild);
    }
  }

  /** 添加一行真实转写(NPC 说完后由后端 transcript 事件触发)。*/
  add(role, text, round) {
    const safeRole = ["consumer", "operator", "mediator"].includes(role) ? role : "mediator";
    this._suppressedRoles.delete(safeRole);
    const roleLabel = { consumer: "消费者", operator: "经营者", mediator: "调解员" }[safeRole];
    this.entries.push({ role: safeRole, text, round });
    const $list = this.element.querySelector(".transcript-panel__list");

    // 如果该角色已经有占位或流式行,就替换(避免重复行)
    const $streaming = $list.querySelector(
      `.transcript-entry--${safeRole}.transcript-entry--placeholder, ` +
      `.transcript-entry--${safeRole}.transcript-entry--streaming`
    );
    if ($streaming) {
      $streaming.classList.remove("transcript-entry--placeholder", "transcript-entry--streaming");
      const $body = $streaming.querySelector(".transcript-entry__body");
      if ($body) $body.textContent = text || "";
      this._scrollToBottom();
      return;
    }

    const $entry = document.createElement("div");
    $entry.className = `transcript-entry transcript-entry--${safeRole}`;
    const $role = document.createElement("span");
    $role.className = "transcript-entry__role";
    $role.textContent = roleLabel;
    const $body = document.createElement("span");
    $body.className = "transcript-entry__body";
    $body.textContent = text || "";
    $entry.append($role, $body);
    $list.appendChild($entry);

    this._trim();
    this._scrollToBottom();
  }

  /**
   * 在 NPC 音频刚开始播放(NPC 还没说完)时插一行占位,
   * 等 transcript 事件到达时由 add() 自动替换掉。
   * 这样视觉上跟得上音频,不会"听到声音但面板是空的"。
   */
  addPlaceholder(role) {
    const safeRole = ["consumer", "operator", "mediator"].includes(role) ? role : "mediator";
    const $list = this.element.querySelector(".transcript-panel__list");

    // 同一角色已有占位就不重复塞
    if ($list.querySelector(
      `.transcript-entry--${safeRole}.transcript-entry--placeholder`
    )) {
      return;
    }

    const roleLabel = { consumer: "消费者", operator: "经营者", mediator: "调解员" }[safeRole];
    const $entry = document.createElement("div");
    $entry.className = `transcript-entry transcript-entry--${safeRole} transcript-entry--placeholder`;
    const $role = document.createElement("span");
    $role.className = "transcript-entry__role";
    $role.textContent = roleLabel;
    const $body = document.createElement("span");
    $body.className = "transcript-entry__body";
    $body.textContent = "正在说话…";
    $entry.append($role, $body);
    $list.appendChild($entry);

    this._trim();
    this._scrollToBottom();
  }

  /**
   * 流式追加文字到指定角色的最新一行。
   * - 如果该角色最新一行是占位("正在说话…"),先去掉占位 class 并替换文字
   * - 如果该角色最新一行是已存在的真实文本,在末尾追加 delta
   * - 如果该角色没有任何行,新建一行
   * 用于接收 Aliyun 的 transcript delta 事件,把 NPC 说话逐字打到面板上。
   */
  appendDelta(role, delta) {
    if (!delta) return;
    if (this._suppressedRoles.has(role)) return; // 被冻结,丢弃残余 delta
    const safeRole = ["consumer", "operator", "mediator"].includes(role) ? role : "mediator";
    const $list = this.element.querySelector(".transcript-panel__list");
    const $entries = $list.querySelectorAll(`.transcript-entry--${safeRole}`);
    const $last = $entries[$entries.length - 1];
    if ($last && $last.classList.contains("transcript-entry--streaming")) {
      // 现有流式行(被 frozen 后用 interrupt 切走的也视作可继续)
      const $body = $last.querySelector(".transcript-entry__body");
      $body.textContent = ($body.textContent || "") + delta;
    } else if ($last && $last.classList.contains("transcript-entry--placeholder")) {
      // 占位行 → 转为流式
      $last.classList.remove("transcript-entry--placeholder");
      $last.classList.add("transcript-entry--streaming");
      const $body = $last.querySelector(".transcript-entry__body");
      $body.textContent = delta;
    } else {
      // 没有行,或最近一行已经是 finalized 文本 → 新开一行流式
      const roleLabel = { consumer: "消费者", operator: "经营者", mediator: "调解员" }[safeRole];
      const $entry = document.createElement("div");
      $entry.className = `transcript-entry transcript-entry--${safeRole} transcript-entry--streaming`;
      const $role = document.createElement("span");
      $role.className = "transcript-entry__role";
      $role.textContent = roleLabel;
      const $body = document.createElement("span");
      $body.className = "transcript-entry__body";
      $body.textContent = delta;
      $entry.append($role, $body);
      $list.appendChild($entry);
      this._trim();
    }
    this._scrollToBottom();
  }

  /**
   * 新一轮 NPC 响应开始:清除"流式"状态,准备接受下一段字幕。
   * 服务端 npc_response_started 事件到达时调用。
   */
  beginStream(role) {
    this._suppressedRoles.delete(role);
  }

  /**
   * 打断指定角色的字幕:把最新一行固化为最终文本,丢弃此后到达的 delta,
   * 等到 beginStream(role) 才重新接受。
   * 用于 PTT / 切换 NPC 时,让"未说完"的文字立刻停下,不覆盖冻结行。
   */
  interrupt(role) {
    const safeRole = ["consumer", "operator", "mediator"].includes(role) ? role : "mediator";
    const $list = this.element.querySelector(".transcript-panel__list");
    const $entries = $list.querySelectorAll(`.transcript-entry--${safeRole}`);
    const $last = $entries[$entries.length - 1];
    if ($last && $last.classList.contains("transcript-entry--placeholder")) {
      $last.remove();
    } else if ($last && $last.classList.contains("transcript-entry--streaming")) {
      $last.classList.remove("transcript-entry--streaming");
    }
    // 即使没有占位/流式行也要清掉"冻结"状态,等新响应开始再重新接受
    this._suppressedRoles.add(safeRole);
  }

  /** 清除面板里的占位行(音频被切断时调用)。*/
  clearLastPlaceholder() {
    const $list = this.element.querySelector(".transcript-panel__list");
    const $ph = $list.querySelector(".transcript-entry--placeholder");
    if ($ph) $ph.remove();
  }
}
