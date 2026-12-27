// 语音通话视图：同一场对话的另一种呈现 —— 像三方通话那样「只看人、只听声音」。
//
// 为什么是独立组件而不是给气泡加类：文字流（ChatBubbles）和通话形态要显示的
// 东西完全不同（气泡 vs 头像 + 说话状态）；两者读的是同一份状态（谁在场、
// 谁在说、麦克风开没开），切换视图只是换渲染目标，不碰底层的 WS / 音频。
//
// 点某个参与者 = 让这位现在回答（和顶部标签点一下等价，走同一个 onPick）。

/** 说话时的扩散环数量（纯装饰，够看出"在动"就行）。 */
const RINGS = 2;

export class CallView {
  constructor({ npcs, names, onPick }) {
    this.npcs = npcs || [];
    this.names = names || {};
    this.onPick = onPick;
    this._active = null;
    this._speaking = null;
    this._micOpen = false;
    this._peers = new Map();
    this._timer = null;
    this._running = false;   // 计时器是否在走（没走过时 stopClock 不能把 _elapsed 算成 Date.now()）
    this._startedAt = 0;
    this._elapsed = 0;
    this.element = this._render();
  }

  _speakName(npc) {
    return (npc && (npc.role_label || npc.name || npc.display_name)) || "";
  }

  _render() {
    const el = document.createElement("div");
    el.className = "call";

    const clock = document.createElement("div");
    clock.className = "call__clock";
    const dot = document.createElement("span");
    dot.className = "call__clock-dot";
    const time = document.createElement("span");
    time.className = "call__time";
    time.textContent = "00:00";
    clock.append(dot, time);
    this._time = time;

    const stage = document.createElement("div");
    stage.className = "call__stage";

    for (const npc of this.npcs) {
      const name = this.names[npc.npc_id] || this._speakName(npc);

      const peer = document.createElement("button");
      peer.className = "call__peer";
      peer.dataset.role = npc.npc_id;
      peer.setAttribute("aria-label", `${name}：点一下让这位先说话`);

      const ring = document.createElement("span");
      ring.className = "call__avatar-wrap";
      for (let i = 0; i < RINGS; i++) {
        const pulse = document.createElement("span");
        pulse.className = "call__pulse";
        ring.appendChild(pulse);
      }

      const avatar = document.createElement("span");
      avatar.className = "call__avatar";
      if (npc.avatar) {
        const img = document.createElement("img");
        img.src = npc.avatar;
        img.alt = "";
        img.addEventListener("error", () => { img.hidden = true; });
        avatar.appendChild(img);
      }
      const initial = document.createElement("span");
      initial.className = "call__initial";
      initial.textContent = name.slice(0, 1);
      avatar.appendChild(initial);
      ring.appendChild(avatar);

      const label = document.createElement("span");
      label.className = "call__name";
      label.textContent = name;

      const tag = document.createElement("span");
      tag.className = "call__tag";
      tag.textContent = "正在说话";

      peer.append(ring, label, tag);
      peer.addEventListener("click", () => {
        if (this.onPick) this.onPick(npc.npc_id);
      });

      this._peers.set(npc.npc_id, { peer, tag });
      stage.appendChild(peer);
    }

    // 「我」—— 调解员本人。语音模式下没有气泡，用这个小方块表示「我在说 / 我没说」
    const me = document.createElement("div");
    me.className = "call__me";
    const meAvatar = document.createElement("span");
    meAvatar.className = "call__me-avatar";
    const meIcon = document.createElement("span");
    meIcon.className = "call__me-initial";
    meIcon.textContent = "我";
    meAvatar.appendChild(meIcon);
    const meText = document.createElement("span");
    meText.className = "call__me-label";
    meText.textContent = "调解员（我）";
    me.append(meAvatar, meText);
    this._me = me;

    const hint = document.createElement("p");
    hint.className = "call__hint";
    hint.textContent = "直接说话，系统自动分配给合适的一方";
    this._hint = hint;

    el.append(clock, stage, me, hint);
    return el;
  }

  /** 当前焦点是谁（和后端 audio_router.active_npc 对齐）。 */
  setActive(npcId) {
    this._active = npcId || null;
    for (const [id, ref] of this._peers) {
      ref.peer.classList.toggle("call__peer--active", id === this._active);
    }
  }

  /** 谁正在说话（没有则传 null）。 */
  setSpeaking(npcId) {
    this._speaking = npcId || null;
    for (const [id, ref] of this._peers) {
      const on = id === this._speaking;
      ref.peer.classList.toggle("call__peer--speaking", on);
      ref.tag.hidden = !on;
    }
  }

  /** 麦克风是否开着（= 没被 NPC 说话挡住）。开着时「我」高亮。 */
  setMicOpen(open) {
    this._micOpen = !!open;
    this._me.classList.toggle("call__me--live", this._micOpen);
  }

  /** 底部一句状态提示，覆盖默认文案。传空则回到默认。 */
  setHint(text) {
    this._hint.textContent = text || "直接说话，系统自动分配给合适的一方";
  }

  // ---------- 通话计时 ----------

  startClock() {
    if (this._timer) return;
    // 首次从 0 起；中途切走再切回来接着上次的 _elapsed 继续
    this._startedAt = Date.now() - this._elapsed;
    this._running = true;
    this._tick();
    this._timer = setInterval(() => this._tick(), 1000);
  }

  stopClock() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    if (!this._running) return;        // 没启动过：别把 _elapsed 写坏
    this._elapsed = Math.max(0, Date.now() - this._startedAt);
    this._running = false;
  }

  _tick() {
    const total = this._running ? Math.max(0, Math.floor((Date.now() - this._startedAt) / 1000)) : 0;
    const m = String(Math.floor(total / 60)).padStart(2, "0");
    const s = String(total % 60).padStart(2, "0");
    this._time.textContent = `${m}:${s}`;
  }

  /** 离开页面 / 结束训练时收尾。 */
  dispose() {
    this.stopClock();
  }
}
