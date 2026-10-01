import { listHistory, clearHistory } from "../api.js?v=v0.0.3-20261001";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.3-20261001";
import { formatUtcTimestamp, toUtcDate } from "../time.js?v=v0.0.3-20261001";
import { escapeHtml, reviewRailHtml } from "../users.js?v=v0.0.3-20261001";

const $app = document.getElementById("app");

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>训练历史</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页"><i class="fa-solid fa-house" aria-hidden="true"></i><span>首页</span></a>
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
        <div class="loading"><div class="loading__spinner"></div><span>加载中...</span></div>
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
      <i class="fa-solid fa-trash-can" aria-hidden="true"></i><span>清空历史记录</span>
    </button>`;
}

function render(items) {
  const $list = document.getElementById("list");
  document.getElementById("history-count").textContent = `${items.length} 条记录`;
  if (items.length === 0) {
    $list.innerHTML = '<div class="loading">暂无训练记录</div>';
    return;
  }
  $list.innerHTML = items.map(historyCardHtml).join("") + clearButtonHtml();
  const $btn = document.getElementById("clear-history");
  if ($btn) $btn.addEventListener("click", onClearHistory);
}

async function onClearHistory() {
  if (!window.confirm("确定清空所有历史记录？此操作不可恢复。")) return;
  try {
    await clearHistory();
    render([]);
  } catch (err) {
    window.alert(err.message);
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
    document.getElementById("list").innerHTML = `<div class="loading" style="color:#fca5a5;">${escapeHtml(err.message)}</div>`;
  }
}

init();