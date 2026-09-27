// 对话气泡区：一个标签 = 一段与某个 NPC 的对话（pocket）。
//
// 存储按 **对话对象**（pocket = consumer / operator）分库，消息自带 **说话人**
// （speaker = consumer / operator / mediator）决定样式。
// 不能按 speaker 分库 —— 调解员的话必须落在"他正在对谁说话"的那个标签里，
// 否则 mediator 的气泡既进不了 consumer 也进不了 operator，永远渲染不出来。
//
// 为什么要"分库存但不分库渲染"：非活跃标签的整段转写照常从后端到达（未读角标要用），
// 但它不能出现在当前屏幕上。所以存储与渲染必须分开。
const POCKETS = ["consumer", "operator"];
const SPEAKERS = ["consumer", "operator", "mediator"];

export class ChatBubbles {
  constructor() {
    this._store = { consumer: [], operator: [] };
    this._role = "consumer";   // 当前标签 = 对话对象
    // 当前正在流式/占位的那一行（每个 pocket 至多一条）。
    // 刻意不入 store —— 只有整段 transcript 落定时才成为一条真正的消息。
    this._pending = { consumer: null, operator: null };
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

  /** 切换标签：清空 DOM，用该对话对象已存的消息重渲染。 */
  setRole(pocket) {
    this._role = POCKETS.includes(pocket) ? pocket : "consumer";
    const list = this._list();
    list.innerHTML = "";
    // 流式行不在 store 里，切走再切回时它已作废 —— 等整段落定后自然会出现。
    this._pending = { consumer: null, operator: null };
    for (const m of this._store[this._role]) {
      list.appendChild(this._buildBubble(m.role, m.text, m.round));
    }
    this._syncEmpty();
    this._scrollToBottom();
  }

  _buildBubble(speaker, text, round) {
    const safe = SPEAKERS.includes(speaker) ? speaker : "mediator";
    const el = document.createElement("div");
    el.className = `bubble bubble--${safe}`;
    el.dataset.role = safe;
    el.textContent = text || "";
    if (round) el.dataset.round = String(round);
    return el;
  }

  /**
   * 记录一条完整消息。
   *
   * @param {string} pocket  这条消息属于哪个对话对象（consumer / operator）
   * @param {string} speaker 谁说的（consumer / operator / mediator）
   *
   * 不属于当前标签时只入库、不渲染。
   */
  addMessage(pocket, speaker, text, round = 0) {
    if (!POCKETS.includes(pocket)) return;
    const spk = SPEAKERS.includes(speaker) ? speaker : "mediator";

    // 只有 NPC 本人的整段转写才顶掉它自己的流式行/占位行。
    // 调解员的消息绝不能顶掉 NPC 的流式行 —— 那会把说话人标错。
    if (pocket === this._role && spk === pocket && this._pending[pocket]) {
      const el = this._pending[pocket];
      el.classList.remove("bubble--streaming", "bubble--placeholder");
      el.textContent = text || "";
      if (round) el.dataset.round = String(round);
      this._pending[pocket] = null;
      this._store[pocket].push({ role: spk, text, round });
      this._syncEmpty();
      this._scrollToBottom();
      return;
    }

    this._store[pocket].push({ role: spk, text, round });
    if (pocket === this._role) {
      const bubble = this._buildBubble(spk, text, round);
      const pending = this._pending[pocket];
      // 调解员先说、NPC 后回，但调解员的整段转写往往比 NPC 的流式/占位行**更晚**到达
      // （ASR 落定晚于模型开始吐字）。此时不能 append 到末尾，要把调解员插到 NPC 那行
      // 之前，否则屏幕上会呈现"NPC 在调解员之前发言"。
      if (spk === "mediator" && pending) {
        this._list().insertBefore(bubble, pending);
      } else {
        this._list().appendChild(bubble);
      }
      this._syncEmpty();
      this._scrollToBottom();
    }
  }

  /** NPC 音频开始播放时先插一行占位，等整段转写到达再替换。 */
  addPlaceholder(pocket) {
    if (pocket !== this._role) return;
    if (this._pending[pocket]) return;
    const el = document.createElement("div");
    el.className = `bubble bubble--${pocket} bubble--placeholder`;
    el.dataset.role = pocket;
    el.textContent = "正在说话…";
    this._list().appendChild(el);
    this._pending[pocket] = el;
    this._syncEmpty();
    this._scrollToBottom();
  }

  /** 流式追加。只对当前标签生效——听不到的声音不该在屏幕上逐字出现。 */
  appendDelta(pocket, delta) {
    if (!delta || pocket !== this._role) return;
    let el = this._pending[pocket];
    if (el && el.classList.contains("bubble--streaming")) {
      el.textContent += delta;
    } else if (el) {
      // 占位行升级为流式行
      el.classList.remove("bubble--placeholder");
      el.classList.add("bubble--streaming");
      el.textContent = delta;
    } else {
      el = this._buildBubble(pocket, delta);
      el.classList.add("bubble--streaming");
      this._list().appendChild(el);
      this._pending[pocket] = el;
      this._syncEmpty();
    }
    this._scrollToBottom();
  }

  /** 音频被切断时清掉还没填上文字的占位行。 */
  clearLastPlaceholder() {
    for (const pocket of POCKETS) {
      const el = this._pending[pocket];
      if (el && el.classList.contains("bubble--placeholder")) {
        el.remove();
        this._pending[pocket] = null;
      }
    }
    this._syncEmpty();
  }

  /** 供标签预览使用：某对话对象最后一条已落定的消息。 */
  lastMessage(pocket) {
    const arr = this._store[pocket];
    if (!arr || arr.length === 0) return null;
    return arr[arr.length - 1];
  }

  reset() {
    this._store = { consumer: [], operator: [] };
    this._pending = { consumer: null, operator: null };
    this.setRole(this._role);
  }
}
