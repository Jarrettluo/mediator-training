import { getHistory } from "../api.js";

const $app = document.getElementById("app");
const sessionId = new URLSearchParams(window.location.search).get("session_id");

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

const roleLabels = {
  mediator: "调解员", consumer: "消费者", operator: "经营者",
  evaluator_hint: "评委提示", round_transition: "回合推进",
};

async function init() {
  if (!sessionId) {
    $app.innerHTML = '<div class="loading">缺少 session_id</div>';
    return;
  }
  try {
    const detail = await getHistory(sessionId);
    $app.innerHTML = `
      <div class="top-bar">
        <div class="top-bar__title">📋 训练详情</div>
        <div class="top-bar__actions">
          <a class="top-bar__btn" href="./history.html">返回</a>
        </div>
      </div>
      <div class="history-detail">
        <div class="history-detail__header">
          <div class="history-detail__title">${escapeHtml(detail.case_id)}</div>
          <div class="history-detail__meta">
            <span class="history-detail__meta-label">开始时间</span><span>${escapeHtml(detail.started_at || "")}</span>
            <span class="history-detail__meta-label">结束时间</span><span>${escapeHtml(detail.ended_at || "")}</span>
            <span class="history-detail__meta-label">回合</span><span>${escapeHtml(detail.current_round || "")}</span>
          </div>
        </div>
        <div class="history-detail__transcript">
          <h2>对话记录 (${(detail.transcript || []).length} 条)</h2>
          ${(detail.transcript || []).map(e => `
            <div class="transcript-detail-entry transcript-detail-entry--${e.role}">
              <div class="transcript-detail-entry__meta">
                第${e.round}回合 · ${roleLabels[e.role] || e.role}
              </div>
              <div>${escapeHtml(e.text)}</div>
            </div>
          `).join("") || "<div>无对话记录</div>"}
        </div>
      </div>
    `;
  } catch (err) {
    $app.innerHTML = `<div class="loading" style="color:var(--color-mic);">${escapeHtml(err.message)}</div>`;
  }
}

init();
