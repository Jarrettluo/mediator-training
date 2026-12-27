// 语音通话视图：同一场对话的另一种呈现 —— 只看人、只听声音的三方通话。
//
// 为什么是独立组件而不是给气泡加类：文字流（ChatBubbles）和通话形态要显示的
// 东西完全不同（气泡 vs 三块正方形）；两者读的是同一份状态（谁在说、麦克风
// 开没开），切换视图只是换渲染目标，不碰底层的 WS / 音频。
//
// 布局（定稿）：上 2 下 1 三块**正方形**砖，左右贴屏幕边、共用 1px 线、无圆角；
// 「你」那格在正中（宽 = 上面一格）。顶栏与砖之间放通话计时，底下是说话提示
// + 红色挂断。点某个当事人砖 = 让这位现在回答（和点顶部标签同一个动作）。
// 轮到谁说话：那一格换成 #F6FBFF、头像放大一点、名字变主色，右下角三根绿色
// 声波线起伏（无圈无底，纯线条）。

/** 默认的底部提示。 */
export const DEFAULT_HINT = "直接说话，系统自动分配给合适的一方";

const NAMES_FALLBACK = ["消费者", "经营者"];

/** 挂在头像里的耳机图标（调解员这一端）。线条风格与全站 Kubai 线稿一致。 */
const HEADSET_SVG =
  '<svg class="call__glyph" viewBox="0 0 24 24" aria-hidden="true">' +
  '<path d="M4 13a8 8 0 0 1 16 0"/>' +
  '<rect x="3" y="13" width="4" height="6" rx="1.6"/>' +
  '<rect x="17" y="13" width="4" height="6" rx="1.6"/></svg>';

/** 挂断图标（横放的听筒，实心 —— 通话界面的通用形状）。 */
const HANGUP_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9c-1.6 0-3.1.25-4.5.72v3.1c0 .45-.3.84-.72.95' +
  '-1.13.35-2.2.89-3.17 1.57-.24.18-.53.28-.83.28-.41 0-.8-.16-1.09-.45L.4 13.63c-.26-.25-.4-.6-.4-.95 ' +
  '0-.36.14-.71.41-.97C3.03 9.03 7.31 7.25 12 7.25s8.97 1.78 11.59 4.46c.27.26.41.61.41.97 0 .35-.14.7-.4.95' +
  'l-1.29 1.55c-.29.29-.68.45-1.09.45-.3 0-.59-.1-.83-.28-1-.68-2.07-1.22-3.2-1.57-.42-.11-.72-.5-.72-.95v-3.1' +
  'C15.1 9.25 13.6 9 12 9z"/></svg>';

/** setInterval 在 Node 里返回 Timeout 对象 —— 不 unref 会把测试进程吊住。 */
function every(ms, fn) {
  const t = setInterval(fn, ms);
  if (t && typeof t.unref === "function") t.unref();
  return t;
}

export class CallView {
  constructor({ npcs, names, onPick, onHangup }) {
    this.npcs = npcs || [];
    this.names = names || {};
    this.onPick = onPick;
    this.onHangup = onHangup;
    this._speaking = null;
    this._timer = null;
    this._running = false;   // 计时器是否在走（没走过时 stopClock 不能把 _elapsed 算成 Date.now()）
    this._startedAt = 0;
    this._elapsed = 0;
    this._tiles = new Map();  // key(npc_id / mediator) -> 该格的根节点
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
    dot.className = "call__dot";
    const time = document.createElement("span");
    time.className = "call__time";
    time.textContent = "00:00";
    clock.append(dot, time);
    this._time = time;

    const grid = document.createElement("div");
    grid.className = "call__grid";
    this.npcs.forEach((npc, i) => {
      grid.appendChild(this._buildTile(npc, i === 0 ? "call__tile--tl" : "call__tile--tr"));
    });
    grid.appendChild(this._buildMe());

    const lower = document.createElement("div");
    lower.className = "call__lower";

    const hint = document.createElement("p");
    hint.className = "call__hint";
    hint.textContent = DEFAULT_HINT;
    this._hint = hint;

    const hangwrap = document.createElement("div");
    hangwrap.className = "call__hangwrap";
    const btn = document.createElement("button");
    btn.className = "call__hangup";
    btn.setAttribute("aria-label", "结束通话");
    btn.innerHTML = HANGUP_SVG;
    btn.addEventListener("click", () => {
      if (this.onHangup) this.onHangup();
    });
    const label = document.createElement("div");
    label.className = "call__hanglabel";
    label.textContent = "结束通话";
    hangwrap.append(btn, label);

    lower.append(hint, hangwrap);
    el.append(clock, grid, lower);
    return el;
  }

  /** 右侧三根绿色声波线（说话时才显示，纯 CSS 起伏）。 */
  _buildSpk() {
    const spk = document.createElement("span");
    spk.className = "call__spk";
    for (let i = 0; i < 3; i++) {
      const bar = document.createElement("i");
      spk.appendChild(bar);
    }
    return spk;
  }

  /** 一位当事人的正方形砖（可点：让这位现在回答）。 */
  _buildTile(npc, extraClass) {
    const name = this.names[npc.npc_id] || this._speakName(npc);

    const tile = document.createElement("div");
    tile.className = `call__tile ${extraClass}`;
    tile.dataset.role = npc.npc_id;

    const avatar = document.createElement("div");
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

    const label = document.createElement("div");
    label.className = "call__name";
    label.textContent = name;

    const sub = document.createElement("div");
    sub.className = "call__sub";
    sub.textContent = npc.display_name || "";

    tile.append(avatar, label, sub, this._buildSpk());
    tile.addEventListener("click", () => {
      if (this.onPick) this.onPick(npc.npc_id);
    });
    this._tiles.set(npc.npc_id, tile);
    return tile;
  }

  /** 调解员自己这格：居中、宽度减半（和上面一砖等宽），耳机图标代替头像。 */
  _buildMe() {
    const tile = document.createElement("div");
    tile.className = "call__tile call__tile--me";
    tile.dataset.role = "mediator";

    const avatar = document.createElement("div");
    avatar.className = "call__avatar call__avatar--me";
    avatar.innerHTML = HEADSET_SVG;

    const label = document.createElement("div");
    label.className = "call__name";
    label.textContent = "你";

    const sub = document.createElement("div");
    sub.className = "call__sub";
    sub.textContent = "调解员";

    tile.append(avatar, label, sub, this._buildSpk());
    this._tiles.set("mediator", tile);
    return tile;
  }

  /** 后端说谁在说话（response.created / done 驱动）。传 null 表示没人说。 */
  setSpeaking(npcId) {
    this._speaking = npcId || null;
    for (const [id, tile] of this._tiles) {
      tile.classList.toggle("call__tile--speaking", id === this._speaking);
    }
  }

  /** 底部一句状态提示，覆盖默认文案。传空则回到默认。 */
  setHint(text) {
    this._hint.textContent = text || DEFAULT_HINT;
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

  /** 离开页面 / 挂断时收尾。 */
  dispose() {
    this.stopClock();
  }
}
