/* 图标系统 —— Lucide 线条图标（ISC License）内联为 SVG，点击/按下有动效反馈。
 *
 * 为什么不用 Font Awesome：它是图标字体，没法做逐图标的动效，而且 CDN 在国内加载慢。
 * 这里每个图标是内联 SVG（viewBox 0 0 24 24，笔画 currentColor），可以单独做动画。
 *
 * 用法：
 *   import { icon, bindIconFeedback, setIcon } from "../icons.js";
 *   html = `<button>${icon("settings")}设置</button>`
 *   bindIconFeedback();            // 页面初始化调一次，给 .icon 绑点击回弹
 *   setIcon($("eyeIcon"), visible ? "eye-off" : "eye");  // 换图形（保持动效）
 *
 * 动效在 css/icons.css：按下即时缩放（:active），松手后再播一次对应图标的动画。
 */

const PATHS = {
  "arrow-down": `<path d="M12 5v14" /> <path d="m19 12-7 7-7-7" />`,
  "arrow-left": `<path d="m12 19-7-7 7-7" /> <path d="M19 12H5" />`,
  "arrow-up": `<path d="m5 12 7-7 7 7" /> <path d="M12 19V5" />`,
  "ban": `<circle cx="12" cy="12" r="10" /> <path d="M4.929 4.929 19.07 19.071" />`,
  "chevron-right": `<path d="m9 18 6-6-6-6" />`,
  "clock": `<circle cx="12" cy="12" r="10" /> <path d="M12 6v6l4 2" />`,
  "eye": `<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" /> <circle cx="12" cy="12" r="3" />`,
  "eye-off": `<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.8 10.8 0 0 1-1.444 2.49" /> <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" /> <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" /> <path d="m2 2 20 20" />`,
  "file-text": `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /> <path d="M14 2v5a1 1 0 0 0 1 1h5" /> <path d="M10 9H8" /> <path d="M16 13H8" /> <path d="M16 17H8" />`,
  "folder-open": `<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />`,
  "history": `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /> <path d="M3 3v5h5" /> <path d="M12 7v5l4 2" />`,
  "hourglass": `<path d="M5 22h14" /> <path d="M5 2h14" /> <path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22" /> <path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2" />`,
  "house": `<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" /> <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />`,
  "id-card": `<path d="M13 19a4 4 0 0 0-8 0" /> <path d="M16 10h2" /> <path d="M16 14h2" /> <circle cx="9" cy="12" r="3" /> <rect x="2" y="5" width="20" height="14" rx="2" />`,
  "key": `<path d="m2 21 9.6-9.6" /> <path d="m7.5 15.5 2.3 2.3a1 1 0 0 1 0 1.4l-2.1 2.1a1 1 0 0 1-1.4 0L4 19" /> <circle cx="15.5" cy="7.5" r="5.5" />`,
  "list-checks": `<path d="M13 5h8" /> <path d="M13 12h8" /> <path d="M13 19h8" /> <path d="m3 17 2 2 4-4" /> <path d="m3 7 2 2 4-4" />`,
  "lock": `<rect width="18" height="11" x="3" y="11" rx="2" ry="2" /> <path d="M7 11V7a5 5 0 0 1 10 0v4" />`,
  "lock-open": `<rect width="18" height="11" x="3" y="11" rx="2" ry="2" /> <path d="M7 11V7a5 5 0 0 1 9.9-1" />`,
  "medal": `<path d="M7.21 15 2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15" /> <path d="M11 12 5.12 2.2" /> <path d="m13 12 5.88-9.8" /> <path d="M8 7h8" /> <circle cx="12" cy="17" r="5" /> <path d="M12 18v-2h-.5" />`,
  "minus": `<path d="M5 12h14" />`,
  "scale": `<path d="M12 3v18" /> <path d="m19 8 3 8a5 5 0 0 1-6 0zV7" /> <path d="M3 7h1a17 17 0 0 0 8-2 17 17 0 0 0 8 2h1" /> <path d="m5 8 3 8a5 5 0 0 1-6 0zV7" /> <path d="M7 21h10" />`,
  "search": `<path d="m21 21-4.34-4.34" /> <circle cx="11" cy="11" r="8" />`,
  "settings": `<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /> <circle cx="12" cy="12" r="3" />`,
  "shield-user": `<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /> <path d="M6.376 18.91a6 6 0 0 1 11.249.003" /> <circle cx="12" cy="11" r="4" />`,
  "smartphone": `<rect x="6" y="2" width="12" height="20" rx="2" ry="2" /> <path d="M12 18h.01" />`,
  "trash-2": `<path d="M10 11v6" /> <path d="M14 11v6" /> <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /> <path d="M3 6h18" /> <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />`,
  "triangle-alert": `<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /> <path d="M12 9v4" /> <path d="M12 17h.01" />`,
  "user": `<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /> <circle cx="12" cy="7" r="4" />`,
  "users": `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /> <path d="M16 3.128a4 4 0 0 1 0 7.744" /> <path d="M22 21v-2a4 4 0 0 0-3-3.87" /> <circle cx="9" cy="7" r="4" />`,
  "users-round": `<path d="M18 21a8 8 0 0 0-16 0" /> <circle cx="10" cy="8" r="5" /> <path d="M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3" />`,
};

/** 生成一个内联图标。size 传数字则输出 px，否则用 em（跟随所在文字大小）。 */
export function icon(name, { size = 0, cls = "", label = "" } = {}) {
  const inner = PATHS[name] || "";
  const style = size ? ` style="width:${size}px;height:${size}px"` : "";
  const a11y = label ? ` role="img" aria-label="${label}"` : ' aria-hidden="true"';
  return `<svg class="icon icon--${name}${cls ? " " + cls : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"${a11y}${style}>${inner}</svg>`;
}

/** 原地替换图标（保留元素本身，动效继续绑定）。 */
export function setIcon(el, name) {
  if (!el) return;
  el.setAttribute("class", `icon icon--${name}${el.dataset.cls ? " " + el.dataset.cls : ""}`);
  el.innerHTML = PATHS[name] || "";
  replay(el);
}

let bound = false;

function replay(el) {
  el.classList.remove("is-pop");
  // 强制回流，保证同一图标连续点击也能重播动画
  void el.getBoundingClientRect();
  el.classList.add("is-pop");
}

/** 全页只绑一次：pointerdown（手指/鼠标按下）时给被点的图标播动画。 */
export function bindIconFeedback() {
  if (bound) return;
  bound = true;
  document.addEventListener("pointerdown", (e) => {
    const t = e.target;
    const el = t && t.closest ? t.closest("svg.icon") : null;
    if (el) replay(el);
  }, { passive: true });
  // 键盘触发（回车/空格）：click 的 detail 为 0
  document.addEventListener("click", (e) => {
    if (e.detail !== 0) return;
    const el = e.target && e.target.closest ? e.target.closest("svg.icon") : null;
    if (el) replay(el);
  });
  document.addEventListener("animationend", (e) => {
    const el = e.target;
    if (el && el.classList && el.classList.contains("icon")) el.classList.remove("is-pop");
  }, true);
}

/* ------------------------------------------------------------------
 * 品牌标志「声·光 / Voice & Spark」：三根圆头声纹柱 + 右上角一颗光点。
 * 和图标同一套逻辑（内联 SVG、currentColor 无关的独立配色），
 * 但它是品牌资产不是 UI 图标，单独给一个构造函数。
 * ------------------------------------------------------------------ */
let markSeq = 0;

/** 品牌标志。size 传数字则 px；tone: "color"（渐变蓝+冰青光）/ "mono"（单色）。 */
export function brandMark({ size = 32, tone = "color", cls = "" } = {}) {
  const id = `ms${++markSeq}`;
  const bars = tone === "mono"
    ? `fill="currentColor"`
    : `fill="url(#${id})"`;
  const spark = tone === "mono" ? `fill="currentColor"` : `fill="#5CD8FF"`;
  return `<svg class="brand-mark${cls ? " " + cls : ""}" viewBox="0 0 256 256" width="${size}" height="${size}" aria-hidden="true">` +
    (tone === "mono"
      ? ""
      : `<defs><linearGradient id="${id}" x1="46" y1="212" x2="196" y2="86" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1953F4"/><stop offset="1" stop-color="#3D7AFF"/></linearGradient></defs>`) +
    `<g ${bars}><rect x="46" y="146" width="34" height="66" rx="17"/><rect x="102" y="96" width="34" height="116" rx="17"/><rect x="158" y="120" width="34" height="92" rx="17"/></g>` +
    `<path ${spark} d="M203 28C207.18 50.8 218.2 61.82 241 66C218.2 70.18 207.18 81.2 203 104C198.82 81.2 187.8 70.18 165 66C187.8 61.82 198.82 50.8 203 28Z"/>` +
    `</svg>`;
}
