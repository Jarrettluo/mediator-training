// 语音通话视图：同一场对话的另一种呈现 —— 像三方通话那样「只看人、只听声音」。
//
// 为什么是独立组件而不是给气泡加类：文字流（ChatBubbles）和通话形态要显示的
// 东西完全不同（气泡 vs 三个圈）；两者读的是同一份状态（谁在场、谁在说、
// 麦克风开没开），切换视图只是换渲染目标，不碰底层的 WS / 音频。
//
// 布局：三个圈（左 = 第一位当事人、中 = 调解员「我」、右 = 第二位当事人）。
// 动态反馈：
//   - 谁在说话 → 那个圈出现扩散环 + 圈体微微放大 + 名字变主色 + 圈下声波条
//   - 声波条高度由真实电平驱动（NPC 音频块 RMS / 调解员麦克风 RMS），不是假动画
// 点某个当事人圈 = 让这位现在回答（和点顶部标签等价，走同一个 onPick）。

/** 说话时的扩散环数量（纯装饰，够看出"在动"就行）。 */
const RINGS = 2;
/** 每个圈下的声波条根数。 */
const BARS = 4;
/** 条的静态高度权重（中间高两边低，像声波）。 */
const BAR_WEIGHTS = [0.55, 1, 0.78, 0.45];
/** 电平衰减：每 tick 保留上一帧的比例（掉得太快会闪，太慢会滞后）。 */
const LEVEL_DECAY = 0.72;
/** 电平刷新节拍（ms）。 */
const TICK_MS = 90;

/**
 * setInterval 的返回值在浏览器里是数字、在 Node 里是 Timeout 对象。
 * 单测在 Node 里跑：不 unref 的话这个 90ms 的定时器会把测试进程一直吊着不退出。
 */
function every(ms, fn) {
  const t = setInterval(fn, ms);
  if (t && typeof t.unref === "function") t.unref();
  return t;
}

export class CallView {
  constructor({ npcs, names, onPick }) {
    this.npcs = npcs || [];
    this.names = names || {};
    this.onPick = onPick;
    this._active = null;
    this._npcSpeaking = null;      // 事件驱动：后端说谁在说
    this._micOpen = false;
    this._levels = {};             // key -> 0..1（平滑后的电平）
    this._peers = new Map();       // key -> { root, bars }
    this._timer = null;
    this._ticker = null;
    this._running = false;         // 计时器是否在走（没走过时 stopClock 不能把 _elapsed 算成 Date.now()）
    this._startedAt = 0;
    this._elapsed = 0;
    this._phase = 0;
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

    // 「我」插在中间：两位当事人分列左右，三角对称（只有一个当事人时插在最后）
    const mid = this.npcs.length === 2 ? 1 : this.npcs.length;
    this.npcs.forEach((npc, i) => {
      if (i === mid) stage.appendChild(this._buildMe());
      stage.appendChild(this._buildPeer(npc));
    });
    if (mid >= this.npcs.length) stage.appendChild(this._buildMe());

    const hint = document.createElement("p");
    hint.className = "call__hint";
    hint.textContent = "直接说话，系统自动分配给合适的一方";
    this._hint = hint;

    el.append(clock, stage, hint);
    this.setVisible(true);
    return el;
  }

  /** 一个当事人的圈（可点：让这位现在回答）。 */
  _buildPeer(npc) {
    const name = this.names[npc.npc_id] || this._speakName(npc);

    const peer = document.createElement("button");
    peer.className = "call__peer";
    peer.dataset.role = npc.npc_id;
    peer.setAttribute("aria-label", `${name}：点一下让这位先说话`);

    const wrap = document.createElement("span");
    wrap.className = "call__ring-wrap";
    for (let i = 0; i < RINGS; i++) {
      const pulse = document.createElement("span");
      pulse.className = "call__pulse";
      wrap.appendChild(pulse);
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
    wrap.appendChild(avatar);

    const label = document.createElement("span");
    label.className = "call__name";
    label.textContent = name;

    const bars = this._buildBars();
    peer.append(wrap, bars, label);
    peer.addEventListener("click", () => {
      if (this.onPick) this.onPick(npc.npc_id);
    });

    this._peers.set(npc.npc_id, { root: peer, bars });
    return peer;
  }

  /** 调解员「我」的圈（不可点 —— 我自己不需要被"点名"）。 */
  _buildMe() {
    const me = document.createElement("div");
    me.className = "call__peer call__peer--me";
    me.dataset.role = "mediator";

    const wrap = document.createElement("span");
    wrap.className = "call__ring-wrap";
    for (let i = 0; i < RINGS; i++) {
      const pulse = document.createElement("span");
      pulse.className = "call__pulse";
      wrap.appendChild(pulse);
    }
    const avatar = document.createElement("span");
    avatar.className = "call__avatar call__avatar--me";
    const initial = document.createElement("span");
    initial.className = "call__initial";
    initial.textContent = "我";
    avatar.appendChild(initial);
    wrap.appendChild(avatar);

    const label = document.createElement("span");
    label.className = "call__name";
    label.textContent = "调解员";

    const bars = this._buildBars();
    me.append(wrap, bars, label);
    this._me = me;
    this._peers.set("mediator", { root: me, bars });
    return me;
  }

  _buildBars() {
    const box = document.createElement("span");
    box.className = "call__bars";
    for (let i = 0; i < BARS; i++) {
      const bar = document.createElement("i");
      bar.style.height = "2px";
      box.appendChild(bar);
    }
    return box;
  }

  /**
   * 只在语音模式可见时才跑电平定时器 —— 文字模式下没必要每 90ms 改一次
   * 隐藏 DOM 的样式（省电，也不跟 90ms 的节拍抢主线程）。
   */
  setVisible(visible) {
    const want = !!visible;
    if (want === !!this._ticker) return;
    if (want) {
      this._ticker = every(TICK_MS, () => this._tickLevels());
    } else {
      clearInterval(this._ticker);
      this._ticker = null;
    }
  }

  /** 当前焦点是谁（和后端 audio_router.active_npc 对齐）。 */
  setActive(npcId) {
    this._active = npcId || null;
    for (const [id, ref] of this._peers) {
      ref.root.classList.toggle("call__peer--active", id === this._active);
    }
  }

  /** 后端说谁在说话（response.created / done 驱动）。传 null 表示没人说。 */
  setSpeaking(npcId) {
    this._npcSpeaking = npcId || null;
    this._applySpeaking();
  }

  /** 麦克风是否开着（= 没被 NPC 说话挡住）。开着时「我」的圈常亮。 */
  setMicOpen(open) {
    this._micOpen = !!open;
    this._me.classList.toggle("call__peer--mic", this._micOpen);
    this._applySpeaking();
  }

  /**
   * 上报某一方的实时电平（0..1）。
   * key 是 npc_id 或 "mediator"。声音进来时该圈会自动进入「正在说」状态。
   */
  setLevel(key, level) {
    if (!this._peers.has(key)) return;
    const v = Math.max(0, Math.min(1, Number(level) || 0));
    this._levels[key] = Math.max(v, (this._levels[key] || 0) * 0.9);
    this._applySpeaking();
  }

  // ---------- 谁在说 → 圈上的动态 ----------

  _speakingKey() {
    if (this._npcSpeaking) return this._npcSpeaking;
    // 麦克风电平超过阈值也算「我在说」（NPC 说话时 capture 被门控停掉，不会打架）
    if ((this._levels.mediator || 0) >= 0.08) return "mediator";
    return null;
  }

  _applySpeaking() {
    const speaking = this._speakingKey();
    this._speaking = speaking;
    for (const [id, ref] of this._peers) {
      ref.root.classList.toggle("call__peer--speaking", id === speaking);
    }
  }

  /** 每 90ms：电平衰减 + 声波条高度重画（说话中给一点呼吸感，避免静止）。 */
  _tickLevels() {
    const speaking = this._speakingKey();
    this._phase += TICK_MS / 90;
    for (const [id, ref] of this._peers) {
      const lvl = Math.max(0, Math.min(1, this._levels[id] || 0));
      const live = speaking === id;
      const bars = ref.bars.children;
      for (let i = 0; i < bars.length; i++) {
        const w = BAR_WEIGHTS[i] || 0.6;
        let amp;
        if (live) {
          // 说话中：真实电平为主，叠一点呼吸（电平为 0 时也还在动）
          const breath = 0.22 + 0.16 * Math.sin(this._phase * 0.9 + i * 0.7);
          amp = Math.max(lvl, breath);
        } else {
          amp = lvl * 0.5;
        }
        const px = 2 + amp * w * 16;
        bars[i].style.height = `${px.toFixed(1)}px`;
      }
    }
    for (const id of Object.keys(this._levels)) {
      const next = this._levels[id] * LEVEL_DECAY;
      this._levels[id] = next < 0.01 ? 0 : next;
    }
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
    this._timer = every(1000, () => this._tick());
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
    if (this._ticker) clearInterval(this._ticker);
    this._ticker = null;
  }
}
