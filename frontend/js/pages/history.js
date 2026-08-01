import { listHistory } from "../api.js";

const $app = document.getElementById("app");

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">📋 训练历史</div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html">返回</a>
      </div>
    </div>
    <div class="history-list" id="list">
      <div class="loading"><div class="loading__spinner"></div>加载中...</div>
    </div>
  `;
}

function formatDate(s) {
  if (!s) return "";
  return s.replace("T", " ").substring(0, 16);
}

function durationLabel(start, end) {
  if (!start || !end) return "";
  const ms = new Date(end) - new Date(start);
  const min = Math.floor(ms / 60000);
  return min > 0 ? `${min} 分钟` : `${Math.floor(ms/1000)} 秒`;
}

async function init() {
  $app.innerHTML = renderShell();
  try {
    const items = await listHistory();
    const $list = document.getElementById("list");
    if (items.length === 0) {
      $list.innerHTML = '<div class="loading">暂无训练记录</div>';
      return;
    }
    $list.innerHTML = items.map(item => `
      <a class="history-item" href="./history-detail.html?session_id=${escapeHtml(item.session_id)}">
        <div class="history-item__title">${escapeHtml(item.case_title || item.case_id)}</div>
        <div class="history-item__meta">
          <span>${formatDate(item.started_at)} · ${durationLabel(item.started_at, item.ended_at)}</span>
          <span class="history-item__status">已完成</span>
        </div>
      </a>
    `).join("");
  } catch (err) {
    document.getElementById("list").innerHTML = `<div class="loading" style="color:var(--color-mic);">${escapeHtml(err.message)}</div>`;
  }
}

init();
