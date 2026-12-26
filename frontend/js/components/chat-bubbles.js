// 对话气泡区：一个标签 = 一段与某个 NPC 的对话（pocket）。
//
// 存储按 **对话对象**（pocket = consumer / operator）分库，消息自带 **说话人**
// （speaker = consumer / operator / mediator）决定样式。
// 不能按 speaker 分库 —— 调解员的话必须落在"他正在对谁说话"的那个标签里，
// 否则 mediator 的气泡既进不了 consumer 也进不了 operator，永远渲染不出来。
//
// 为什么要"分库存但不分库渲染"：非活跃标签的整段转写照常从后端到达（未读角标要用），
// 但它不能出现在当前屏幕上。所以存储与渲染必须分开。
//
// 自动路由（auto_route）模式下不再由用户切标签：后端判「该谁说」并自动切人，
// 界面合并成一条对话流（按到达顺序），NPC 气泡上标出说话人名字，靠音色+名字分辨。
const POCKETS = ["consumer", "operator"];
const SPEAKERS = ["consumer", "operator", "mediator"];

export class ChatBubbles {
  constructor() {
    this._store = { consumer: [], operator: [] };
    // 自动路由：合并流的顺序表（只有完整消息，pending/streaming 不入）。
    this._all = [];
    this._merged = false;
    this._role = "consumer";   // 当前标签 = 对话对象
    this._names = {};          // npc_id -> 显示名（合并流里标在气泡上方）
    // 当前正在流式/占位的那一行（每个 pocket 至多一条）。
    // 刻意不入 store —— 只有整段 transcript 落定时才成为一条真正的消息。
    this._pending = { consumer: null, operator: null };
    this.element = this._render();
  }

  get role() {
    return this._role;
  }

  get merged() {
    return this._merged;
  }

  /** 自动路由：合并为单一对话流（跨角色不再切标签看历史）。 */
  setMerged(flag) {
    const next = !!flag;
    if (next === this._merged) return;
    this._merged = next;
    this._rerender();
  }

  /** 合并流里 NPC 气泡的说话人名字（npc_id -> 称呼）。 */
  setNames(map) {
    this._names = map || {};
    if (this._merged) this._rerender();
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

  /** 重渲染当前视图（合并流全部 / 单标签该 pocket）。 */
  _rerender() {
    const list = this._list();
    list.innerHTML = "";
    // 流式行不在 store 里，重渲染时它已作废 —— 等整段落定后自然会出现。
    this._pending = { consumer: null, operator: null };
    if (this._merged) {
      for (const m of this._all) list.appendChild(this._buildBubble(m.role, m.text, m.round, m.pocket));
    } else {
      for (const m of this._store[this._role]) {
        list.appendChild(this._buildBubble(m.role, m.text, m.round, this._role));
      }
    }
    this._syncEmpty();
    this._scrollToBottom();
  }

  /** 切换标签：清空 DOM，用该对话对象已存的消息重渲染。合并流下仅记录当前标签。 */
  setRole(pocket) {
    this._role = POCKETS.includes(pocket) ? pocket : "consumer";
    if (this._merged) return;   // 合并流不按标签重绘
    this._rerender();
  }

  _buildBubble(speaker, text, round, pocket = null) {
    const safe = SPEAKERS.includes(speaker) ? speaker : "mediator";
    const el = document.createElement("div");
    el.className = `bubble bubble--${safe}`;
    el.dataset.role = safe;
    if (pocket) el.dataset.pocket = pocket;
    // 合并流里 NPC 气泡标出说话人，配合音色方便分辨谁在说
    if (this._merged && safe !== "mediator") {
      const who = document.createElement("span");
      who.className = "bubble__who";
      who.textContent = this._names[safe] || safe;
      el.appendChild(who);
    }
    const body = document.createTextNode(text || "");
    el.appendChild(body);
    if (round) el.dataset.round = String(round);
    return el;
  }

  /**
   * 记录一条完整消息。
   *
   * @param {string} pocket  这条消息属于哪个对话对象（consumer / operator）
   * @param {string} speaker 谁说的（consumer / operator / mediator）
   *
   * 手动模式下不属于当前标签时只入库、不渲染；合并流下全部按到达顺序渲染。
   */
  addMessage(pocket, speaker, text, round = 0) {
    if (!POCKETS.includes(pocket)) return;
    const spk = SPEAKERS.includes(speaker) ? speaker : "mediator";
    const visible = this._merged || pocket === this._role;

    // 只有 NPC 本人的整段转写才顶掉它自己的流式行/占位行。
    // 调解员的消息绝不能顶掉 NPC 的流式行 —— 那会把说话人标错。
    if (visible && spk === pocket && this._pending[pocket]) {
      const el = this._pending[pocket];
      el.classList.remove("bubble--streaming", "bubble--placeholder");
      el.textContent = "";
      if (this._merged) {
        const who = document.createElement("span");
        who.className = "bubble__who";
        who.textContent = this._names[spk] || spk;
        el.appendChild(who);
      }
      el.appendChild(document.createTextNode(text || ""));
      if (round) el.dataset.round = String(round);
      this._pending[pocket] = null;
      this._store[pocket].push({ role: spk, text, round });
      if (this._merged) this._all.push({ role: spk, text, round, pocket });
      this._syncEmpty();
      this._scrollToBottom();
      return;
    }

    this._store[pocket].push({ role: spk, text, round });
    if (this._merged) this._all.push({ role: spk, text, round, pocket });
    if (visible) {
      const bubble = this._buildBubble(spk, text, round, pocket);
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
    if (!this._merged && pocket !== this._role) return;
    if (this._pending[pocket]) return;
    const el = document.createElement("div");
    el.className = `bubble bubble--${pocket} bubble--placeholder`;
    el.dataset.role = pocket;
    el.dataset.pocket = pocket;
    if (this._merged) {
      const who = document.createElement("span");
      who.className = "bubble__who";
      who.textContent = this._names[pocket] || pocket;
      el.appendChild(who);
    }
    el.appendChild(document.createTextNode("正在说话…"));
    this._list().appendChild(el);
    this._pending[pocket] = el;
    this._syncEmpty();
    this._scrollToBottom();
  }

  /** 流式追加。手动模式下只对当前标签生效；合并流下任意 NPC 都显示。 */
  appendDelta(pocket, delta) {
    if (!delta) return;
    if (!this._merged && pocket !== this._role) return;
    let el = this._pending[pocket];
    if (el && el.classList.contains("bubble--streaming")) {
      el.appendChild(document.createTextNode(delta));
    } else if (el) {
      // 占位行升级为流式行
      el.classList.remove("bubble--placeholder");
      el.classList.add("bubble--streaming");
      el.textContent = "";
      if (this._merged) {
        const who = document.createElement("span");
        who.className = "bubble__who";
        who.textContent = this._names[pocket] || pocket;
        el.appendChild(who);
      }
      el.appendChild(document.createTextNode(delta));
    } else {
      el = this._buildBubble(pocket, delta, 0, pocket);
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
}
