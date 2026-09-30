import { listHistory } from "../api.js";
import { ensureAuthed } from "../auth-guard.js";
import { formatUtcTimestamp, toUtcDate } from "../time.js";

const $app = document.getElementById("app");

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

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

function formatDate(s) {
  return formatUtcTimestamp(s);
}

function durationLabel(start, end) {
  const s = toUtcDate(start);
  const e = toUtcDate(end);
  if (!s || !e) return "";
  const ms = e - s;
  const min = Math.floor(ms / 60000);
  return min > 0 ? `${min} 分钟` : `${Math.max(0, Math.floor(ms / 1000))} 秒`;
}

async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  $app.innerHTML = renderShell();
  try {
    const items = await listHistory();
    const $list = document.getElementById("list");
    document.getElementById("history-count").textContent = `${items.length} 条记录`;
    if (items.length === 0) {
      $list.innerHTML = '<div class="loading">暂无训练记录</div>';
      return;
    }
    $list.innerHTML = items.map(item => `
      <a class="history-item" href="./history-detail.html?session_id=${encodeURIComponent(item.session_id)}">
        <div class="history-item__title">${escapeHtml(item.case_title || item.case_id)}</div>
        <div class="history-item__meta">
          <span>${formatDate(item.started_at)} · ${durationLabel(item.started_at, item.ended_at)}</span>
          <span class="history-item__status">已完成</span>
        </div>
      </a>
    `).join("");
  } catch (err) {
    document.getElementById("list").innerHTML = `<div class="loading" style="color:#fca5a5;">${escapeHtml(err.message)}</div>`;
  }
}

init();
