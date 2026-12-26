/* 图标系统 —— Kubai Icons（MIT）line 线稿，自托管在 ./assets/kubai/
 *
 * 为什么用 Kubai 而不是 Font Awesome：它是内联 SVG 的 web component，每个图标自带
 * 「悬停/点按」的两帧动效（文件夹翻开、日历翻页、天平摆动…），而且运行时 + 图标模块
 * 都自托管，没有 CDN 请求（Font Awesome 的字体图标做不了逐图标动效，CDN 在国内还慢）。
 *
 * 用法：
 *   import { icon, setIcon, brandMark } from "../icons.js";
 *   html = `<button>${icon("settings")}设置</button>`
 *   setIcon($("eyeIcon"), visible ? "eye-off" : "eye");   // 换图形
 *
 * 动效由 Kubai 运行时自己管：icon() 默认带 trigger="auto"（点/按最近的按钮或链接就播），
 * 纯装饰图标传 trigger="none"。prefers-reduced-motion 下 Kubai 会自己停下。
 */

import "../assets/kubai/element.js?v=v0.0.11-20261226";

/** 应用标志用的图标名（Kubai 的 speech：人头像 + 两道声波 = 开口说话 / 语音训练）。 */
export const BRAND_ICON = "speech";

/**
 * 生成一个 Kubai 图标元素。
 * size 传数字则固定 px；不传则 1em（CSS 里让尺寸跟着字号走）。
 * trigger: "auto"（跟最近的按钮/链接联动，默认）/ "hover"（只在自己身上）/ "none"（装饰）
 */
export function icon(name, { size = 0, cls = "", label = "", trigger = "auto" } = {}) {
  const px = size || 16;
  const clsAttr = `icon icon--${name}${cls ? " " + cls : ""}`;
  const a11y = label ? ` label="${label}"` : "";
  return `<kubai-icon class="${clsAttr}" name="${name}" icon-style="line" size="${px}" trigger="${trigger}"${a11y}></kubai-icon>`;
}

/** 原地换图标（保留元素本身，动效继续由 Kubai 管）。 */
export function setIcon(el, name) {
  if (!el) return;
  el.setAttribute("name", name);
  el.setAttribute("class", `icon icon--${name}${el.dataset.cls ? " " + el.dataset.cls : ""}`);
}

/**
 * 品牌标志：Kubai 的 speech 图标（和 UI 图标同一套线条语言）。
 * 传入 size 为像素边长；外面套的蓝色圆角方块由各页 CSS 决定。
 */
export function brandMark({ size = 24, cls = "" } = {}) {
  return `<kubai-icon class="brand-mark${cls ? " " + cls : ""}" name="${BRAND_ICON}" icon-style="line" size="${size}" trigger="none"></kubai-icon>`;
}
