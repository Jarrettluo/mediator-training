/* 交互层 —— 统一的 toast / 确认弹窗 / 加载态。
 *
 * 为什么要有这一层：以前各页自己写一套 —— history 用 window.confirm/alert（微信里很难看、
 * 不可样式化、无法禁用），settings 用 alert，user-detail 自己拼 div，训练页又一套。
 * 这里收成三个 API，样式在 css/ui.css，图标用 Kubai（和全站一致）。
 *
 *   import { toast, confirmDialog, setBusy } from "../ui.js";
 *   toast("已保存", { kind: "ok" });
 *   if (await confirmDialog({ title: "删除？", bodyHtml: "…", danger: true, confirmLabel: "删除" })) …
 *   setBusy(btn, true, "删除中…");
 */

import { icon } from "./icons.js?v=v0.0.29-20261227";

/* ============ toast ============ */

let toastEl = null;
let toastTimer = null;

/** 轻提示。kind: "info" | "ok" | "error"。duration 毫秒。 */
export function toast(message, { kind = "info", duration = 2400 } = {}) {
  if (typeof document === "undefined" || !document.body) return null;
  if (!toastEl || !toastEl.isConnected) {
    toastEl = document.getElementById("toast");
  }
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.id = "toast";
    document.body.appendChild(toastEl);
  }
  const name = kind === "ok" ? "circle-check" : kind === "error" ? "circle-alert" : "info";
  toastEl.className = `toast toast--${kind}`;
  toastEl.setAttribute("role", "status");
  toastEl.innerHTML = `${icon(name, { size: 16, cls: "toast__icon" })}<span class="toast__text"></span>`;
  const text = toastEl.querySelector(".toast__text");
  if (text) text.textContent = String(message ?? "");
  else toastEl.textContent = String(message ?? "");

  // 重播 transition：先摘掉 show，强制回流，再加回来
  toastEl.classList.remove("show");
  void toastEl.offsetWidth;
  toastEl.classList.add("show");

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl && toastEl.classList.remove("show"), duration);
  return toastEl;
}

/* ============ 确认弹窗 ============ */

/**
 * 二次确认。返回 Promise<boolean>（确定 true / 取消 false）。
 * 不传 confirmLabel 时按 danger 给「删除/确定」；点蒙层或按 Esc 视为取消。
 */
export function confirmDialog({
  title,
  bodyHtml = "",
  confirmLabel = "确定",
  cancelLabel = "取消",
  danger = false,
  iconName = "",
} = {}) {
  if (typeof document === "undefined" || !document.body) return Promise.resolve(false);

  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "dialog-overlay";
    overlay.setAttribute("role", "presentation");

    const dialog = document.createElement("div");
    dialog.className = `dialog${danger ? " dialog--danger" : ""}`;
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "true");

    const iconWrap = document.createElement("div");
    iconWrap.className = "dialog__icon";
    iconWrap.innerHTML = icon(iconName || (danger ? "triangle-alert" : "info"), { size: 22 });
    iconWrap.setAttribute("aria-hidden", "true");

    const heading = document.createElement("div");
    heading.className = "dialog__title";
    heading.textContent = String(title ?? "");

    const body = document.createElement("div");
    body.className = "dialog__body";
    if (bodyHtml) body.innerHTML = bodyHtml;
    else body.hidden = true;

    const actions = document.createElement("div");
    actions.className = "dialog__actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "dialog__btn dialog__btn--cancel";
    cancelBtn.textContent = cancelLabel;

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "dialog__btn dialog__btn--confirm";
    confirmBtn.textContent = confirmLabel;

    const finish = (result) => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
    };

    cancelBtn.addEventListener("click", () => finish(false));
    confirmBtn.addEventListener("click", () => finish(true));
    overlay.addEventListener("click", (e) => { if (e.target === overlay) finish(false); });
    document.addEventListener("keydown", onKey, true);

    actions.append(cancelBtn, confirmBtn);
    dialog.append(iconWrap, heading);
    if (bodyHtml) dialog.appendChild(body);
    dialog.appendChild(actions);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    // 危险操作默认聚焦「取消」，避免手滑回车删掉东西
    try {
      (danger ? cancelBtn : confirmBtn).focus({ preventScroll: true });
    } catch (_) { /* 老 webview 不支持参数 */ }
  });
}

/* ============ 按钮忙碌态 ============ */

const busyLabel = new WeakMap();

/** 给按钮加/去忙碌态：禁用 + 转圈；传 label 会临时替换文字（原文字记下来，恢复时写回）。 */
export function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    if (!busyLabel.has(btn)) {
      busyLabel.set(btn, btn.tagName === "INPUT" ? btn.value : btn.textContent);
    }
    btn.disabled = true;
    btn.classList.add("is-busy");
    if (label) {
      btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span>${escapeHtml(label)}`;
    }
  } else {
    btn.disabled = false;
    btn.classList.remove("is-busy");
    if (busyLabel.has(btn)) {
      btn.textContent = busyLabel.get(btn);
      busyLabel.delete(btn);
    }
  }
}

/** 卡片级忙碌态（创建训练 / 删除中的整卡转圈）。 */
export function setCardBusy(el, busy) {
  if (!el) return;
  el.classList.toggle("is-loading", !!busy);
  if (busy) el.setAttribute("aria-busy", "true");
  else el.removeAttribute("aria-busy");
}

/* ============ 骨架屏片段 ============ */

/** 列表骨架：n 张卡（每张 1 行标题 + 2 行正文 + 1 行元信息）。 */
export function skeletonCards(n = 3) {
  return Array.from({ length: n }, () => `
    <div class="skel-card" aria-hidden="true">
      <span class="skeleton"></span>
      <span class="skeleton"></span>
      <span class="skeleton"></span>
      <span class="skeleton"></span>
    </div>`).join("");
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}
