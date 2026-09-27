// 对话气泡区：按角色分库存消息，只渲染当前视图角色的那部分。
//
// 为什么要"分库存但不分库渲染"：非活跃角色的整段转写照常从后端到达（未读角标要用），
// 但它不能出现在当前屏幕上。所以存储与渲染必须分开。
const ROLES = ["consumer", "operator", "mediator"];

export class ChatBubbles {
  constructor() {
    this._store = { consumer: [], operator: [], mediator: [] };
    this._role = "consumer";
    this.element = this._render();
  }

  get role() {
    return this._role;
  }

  _render() {
    const el = document.createElement("div");
    el.className = "chat";

    const empty = document.createElement("div");
    empty.className = "chat-empty";
    empty.textContent = "开始对话后，内容会显示在这里";
    empty.hidden = false;

    const list = document.createElement("div");
    list.className = "chat__list";
    list.setAttribute("aria-live", "polite");

    el.append(empty, list);
    return el;
  }

  _list() {
    return this.element.querySelector(".chat__list");
  }

  // 判据取"列表里有没有可见气泡"，而不是存储里有没有消息：
  // 占位行（"正在说话…"）还没进存储，但它已经在屏幕上，此时不该再显示空态提示。
  _syncEmpty() {
    const empty = this.element.querySelector(".chat-empty");
    if (empty) empty.hidden = this._list().children.length > 0;
  }

  _scrollToBottom() {
    const list = this._list();
    list.scrollTop = list.scrollHeight;
  }

  /** 切换视图角色：清空 DOM，用该角色已存的消息重渲染。 */
  setRole(role) {
    this._role = ROLES.includes(role) ? role : "consumer";
    const list = this._list();
    list.innerHTML = "";
    for (const m of this._store[this._role]) {
      list.appendChild(this._buildBubble(m.role, m.text, m.round));
    }
    this._syncEmpty();
    this._scrollToBottom();
  }

  _buildBubble(role, text, round) {
    const safe = ROLES.includes(role) ? role : "mediator";
    const el = document.createElement("div");
    el.className = `bubble bubble--${safe}`;
    el.dataset.role = safe;
    el.textContent = text || "";
    if (round) el.dataset.round = String(round);
    return el;
  }

  _lastVisible(role) {
    const bubbles = this._list().querySelectorAll(`.bubble--${role}`);
    return bubbles[bubbles.length - 1] || null;
  }

  /** 记录一条完整消息。不属于当前视图时只入库，不渲染。 */
  addMessage(role, text, round = 0) {
    if (!ROLES.includes(role)) return;
    // 已有同角色的流式行/占位行 → 原地升级为最终文本，不新增一行
    if (role === this._role) {
      const last = this._lastVisible(role);
      if (last && (last.classList.contains("bubble--streaming")
                || last.classList.contains("bubble--placeholder"))) {
        last.classList.remove("bubble--streaming", "bubble--placeholder");
        last.textContent = text || "";
        if (round) last.dataset.round = String(round);
        this._store[role].push({ role, text, round });
        this._syncEmpty();
        this._scrollToBottom();
        return;
      }
    }
    this._store[role].push({ role, text, round });
    if (role === this._role) {
      this._list().appendChild(this._buildBubble(role, text, round));
      this._syncEmpty();
      this._scrollToBottom();
    }
  }

  /** NPC 音频开始播放时先插一行占位，等整段转写到达再替换。 */
  addPlaceholder(role) {
    if (role !== this._role) return;
    if (this._lastVisible(role)?.classList.contains("bubble--placeholder")) return;
    const el = document.createElement("div");
    el.className = `bubble bubble--${role} bubble--placeholder`;
    el.dataset.role = role;
    el.textContent = "正在说话…";
    this._list().appendChild(el);
    this._syncEmpty();
    this._scrollToBottom();
  }

  /** 流式追加。只对当前视图角色生效——听不到的声音不该在屏幕上逐字出现。 */
  appendDelta(role, delta) {
    if (!delta || role !== this._role) return;
    const last = this._lastVisible(role);
    if (last && last.classList.contains("bubble--streaming")) {
      last.textContent += delta;
    } else if (last && last.classList.contains("bubble--placeholder")) {
      last.classList.remove("bubble--placeholder");
      last.classList.add("bubble--streaming");
      last.textContent = delta;
    } else {
      const el = this._buildBubble(role, delta);
      el.classList.add("bubble--streaming");
      this._list().appendChild(el);
      this._syncEmpty();
    }
    this._scrollToBottom();
  }

  /** 音频被切断时清掉还没填上文字的占位行。 */
  clearLastPlaceholder() {
    const list = this._list();
    const ph = list.querySelector(".bubble--placeholder");
    if (ph) ph.remove();
    this._syncEmpty();
  }

  /** 供标签预览使用：某角色最后一条已落定的消息。 */
  lastMessage(role) {
    const arr = this._store[role];
    if (!arr || arr.length === 0) return null;
    return arr[arr.length - 1];
  }

  reset() {
    this._store = { consumer: [], operator: [], mediator: [] };
    this.setRole(this._role);
  }
}
