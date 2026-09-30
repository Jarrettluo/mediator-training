import { getHistory } from "../api.js";
import { ensureAuthed } from "../auth-guard.js";
import { formatUtcTimestamp } from "../time.js";

const $app = document.getElementById("app");
const sessionId = new URLSearchParams(window.location.search).get("session_id");

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

const roleLabels = {
  mediator: "调解员", consumer: "消费者", operator: "经营者",
  round_transition: "回合推进",
};

function renderHeader() {
  return `
    <div class="top-bar">
      <div class="top-bar__title"><i class="fa-solid fa-file-lines" aria-hidden="true"></i><span>训练详情</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./history.html" aria-label="返回历史"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>历史</span></a>
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页"><i class="fa-solid fa-house" aria-hidden="true"></i><span>首页</span></a>
      </div>
    </div>
  `;
}

async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  if (!sessionId) {
    $app.innerHTML = `${renderHeader()}<div class="loading">缺少 session_id</div>`;
    return;
  }
  try {
    const detail = await getHistory(sessionId);
    $app.innerHTML = `
      ${renderHeader()}
      <main class="history-detail">
        <a class="history-detail__back" href="./history.html"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i><span>返回历史列表</span></a>
        <section class="history-detail__header">
          <div class="history-detail__title">${escapeHtml(detail.case_title || detail.case_id)}</div>
          <div class="history-detail__meta">
            <span class="history-detail__meta-label">开始时间</span><span>${escapeHtml(formatUtcTimestamp(detail.started_at))}</span>
            <span class="history-detail__meta-label">结束时间</span><span>${escapeHtml(formatUtcTimestamp(detail.ended_at))}</span>
            <span class="history-detail__meta-label">回合</span><span>${escapeHtml(detail.current_round || "")}</span>
          </div>
        </section>
        <section class="history-detail__transcript">
          <h2>对话记录（${(detail.transcript || []).length} 条）</h2>
          ${(detail.transcript || []).map(e => `
            <div class="transcript-detail-entry transcript-detail-entry--${escapeHtml(e.role)}">
              <div class="transcript-detail-entry__meta">第${escapeHtml(e.round)}回合 · ${escapeHtml(roleLabels[e.role] || e.role)}</div>
              <div>${escapeHtml(e.text)}</div>
            </div>
          `).join("") || "<div>无对话记录</div>"}
        </section>
      </main>
    `;
  } catch (err) {
    $app.innerHTML = `${renderHeader()}<div class="loading" style="color:#fca5a5;">${escapeHtml(err.message)}</div>`;
  }
}

init();
