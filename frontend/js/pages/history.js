import { listHistory, clearHistory } from "../api.js?v=v0.0.10-20261226";
import { icon } from "../icons.js?v=v0.0.10-20261226";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.10-20261226";
import { formatUtcTimestamp, toUtcDate } from "../time.js?v=v0.0.10-20261226";
import { escapeHtml, reviewRailHtml } from "../users.js?v=v0.0.10-20261226";
import { toast, confirmDialog, skeletonCards } from "../ui.js?v=v0.0.10-20261226";

const $app = document.getElementById("app");

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">${icon("history", { size: 20 })}<span>训练历史</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页">${icon("home")}<span>首页</span></a>
      </div>
    </div>
    <main class="history-page">
      <div class="section-heading">
        <div>
          <div class="section-heading__eyebrow">Session archive</div>
          <h1 class="section-heading__title">历史训练</h1>
        </div>
        <span class="section-heading__count" id="history-count"></span>
      </div>
      <div class="history-list" id="list">
        ${skeletonCards(3)}
      </div>
    </main>
  `;
}

function durationLabel(start, end) {
  const s = toUtcDate(start);
  const e = toUtcDate(end);
  if (!s || !e) return "";
  const ms = e - s;
  const min = Math.floor(ms / 60000);
  return min > 0 ? `${min} 分钟` : `${Math.max(0, Math.floor(ms / 1000))} 秒`;
}

function summaryOneLine(s) {
  if (!s) return "";
  const t = String(s).trim();
  return t.length > 48 ? `${t.slice(0, 48)}…` : t;
}

function historyCardHtml(item) {
  const summary = summaryOneLine(item.case_summary);
  return `
    <a class="history-item" href="./history-detail.html?session_id=${encodeURIComponent(item.session_id)}">
      <div class="history-item__body">
        <div class="history-item__title">${escapeHtml(item.case_title || item.case_id)}</div>
        ${summary ? `<div class="history-item__summary">${escapeHtml(summary)}</div>` : ""}
        <div class="history-item__meta">
          <span>${formatUtcTimestamp(item.started_at)} · ${durationLabel(item.started_at, item.ended_at)}</span>
          ${item.difficulty_label ? `<span class="history-item__tag">${escapeHtml(item.difficulty_label)}</span>` : ""}
        </div>
      </div>
      ${reviewRailHtml(item)}
    </a>`;
}

function clearButtonHtml() {
  return `
    <button class="history-clear" id="clear-history" type="button">
      ${icon("trash")}<span>清空历史记录</span>
    </button>`;
}

/** 空态：给一个回首页开练的入口，而不是留一行「暂无记录」让人发呆。 */
function emptyHtml() {
  return `
    <div class="empty">
      <div class="empty__icon">${icon("history", { size: 22 })}</div>
      <div class="empty__title">还没有训练记录</div>
      <div class="empty__hint">完成一次调解训练后，对话与 AI 评分会保存在这里</div>
      <a class="empty__action" href="./index.html">${icon("home")}<span>去选案例</span></a>
    </div>`;
}

function render(items) {
  const $list = document.getElementById("list");
  document.getElementById("history-count").textContent = `${items.length} 条记录`;
  if (items.length === 0) {
    $list.innerHTML = emptyHtml();
    return;
  }
  $list.innerHTML = items.map(historyCardHtml).join("") + clearButtonHtml();
  const $btn = document.getElementById("clear-history");
  if ($btn) $btn.addEventListener("click", onClearHistory);
}

async function onClearHistory() {
  const ok = await confirmDialog({
    title: "清空历史记录？",
    bodyHtml: "全部训练记录与 AI 评分将被删除，<b>无法恢复</b>。",
    confirmLabel: "清空",
    danger: true,
  });
  if (!ok) return;
  try {
    await clearHistory();
    render([]);
    toast("已清空历史记录", { kind: "ok" });
  } catch (err) {
    toast(err.message || "清空失败，请重试", { kind: "error" });
  }
}

async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  $app.innerHTML = renderShell();
  try {
    const items = await listHistory();
    render(items);
  } catch (err) {
    document.getElementById("list").innerHTML = `
      <div class="empty">
        <div class="empty__icon">${icon("triangle-alert", { size: 22 })}</div>
        <div class="empty__title">加载失败</div>
        <div class="empty__hint">${escapeHtml(err.message || "请检查网络后重试")}</div>
        <button class="empty__action" id="retry-load" type="button">${icon("rotate-ccw")}<span>重试</span></button>
      </div>`;
    const retry = document.getElementById("retry-load");
    if (retry) retry.addEventListener("click", () => init());
  }
}

init();
