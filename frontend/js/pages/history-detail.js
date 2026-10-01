import { getHistory } from "../api.js?v=v0.0.2-20260930";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.2-20260930";
import { clampScore, reviewBadge } from "../score.js?v=v0.0.2-20260930";
import { formatUtcTimestamp } from "../time.js?v=v0.0.2-20260930";

const $app = document.getElementById("app");
const sessionId = new URLSearchParams(window.location.search).get("session_id");

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

const roleLabels = {
  mediator: "调解员", consumer: "消费者", operator: "经营者",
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

function renderCaseHeader(detail) {
  const metaRows = [
    detail.trainer && ["训练人员", detail.trainer],
    ["开始时间", formatUtcTimestamp(detail.started_at)],
    ["结束时间", formatUtcTimestamp(detail.ended_at)],
    detail.difficulty_label && ["难度", detail.difficulty_label],
  ].filter(Boolean);
  return `
    <section class="history-detail__header">
      <div class="history-detail__title">${escapeHtml(detail.case_title || detail.case_id)}</div>
      ${detail.case_summary ? `<div class="history-detail__summary">${escapeHtml(detail.case_summary)}</div>` : ""}
      <div class="history-detail__meta">
        ${metaRows.map(([label, value]) => `
          <span class="history-detail__meta-label">${escapeHtml(label)}</span><span>${escapeHtml(value)}</span>
        `).join("")}
      </div>
    </section>`;
}

function renderReviewCard(review) {
  const badge = reviewBadge(review?.status, review?.score);
  const title = '<h2>AI 评审</h2>';

  if (badge.status === "done" && review) {
    return `
      <section class="review-card">
        <div class="review-card__head">
          ${title}
          <span class="review-card__badge review-card__badge--${badge.tone}">
            <i class="fa-solid ${badge.icon}" aria-hidden="true"></i>
            <span class="review-card__badge-score">${badge.score}</span>
            <span>${escapeHtml(badge.label)}</span>
          </span>
        </div>
        <div class="review-card__dims">
          ${(review.dimensions || []).map(dim => `
            <div class="review-dim">
              <div class="review-dim__row">
                <span class="review-dim__row-name">${escapeHtml(dim.name)}</span>
                <span class="review-dim__row-score">${escapeHtml(dim.score)}</span>
              </div>
              <div class="review-dim__bar"><div class="review-dim__fill" style="width:${clampScore(dim.score)}%"></div></div>
              ${dim.comment ? `<div class="review-dim__comment">${escapeHtml(dim.comment)}</div>` : ""}
            </div>
          `).join("")}
        </div>
        <div class="review-card__section">
          <h3>评审意见</h3>
          <p>${escapeHtml(review.opinion)}</p>
        </div>
        <div class="review-card__section">
          <h3>调整建议</h3>
          <p>${escapeHtml(review.suggestions)}</p>
        </div>
      </section>`;
  }

  const hint = {
    pending: "AI 正在评分，稍后自动刷新…",
    failed: "评分生成失败，可稍后重新打开本页重试。",
    none: "该次训练暂无评分。",
  }[badge.status];
  return `
    <section class="review-card">
      <div class="review-card__head">${title}</div>
      <div class="review-card__empty">
        <i class="fa-solid ${badge.icon}" aria-hidden="true"></i>
        <span>${escapeHtml(hint)}</span>
      </div>
    </section>`;
}

function renderTranscript(detail) {
  const entries = detail.transcript || [];
  return `
    <section class="history-detail__transcript">
      <h2>对话记录（${entries.length} 条）</h2>
      ${entries.map(e => `
        <div class="transcript-detail-entry transcript-detail-entry--${escapeHtml(e.role)}">
          <div class="transcript-detail-entry__meta">第${escapeHtml(e.round)}回合 · ${escapeHtml(roleLabels[e.role] || e.role)}</div>
          <div>${escapeHtml(e.text)}</div>
        </div>
      `).join("") || "<div>无对话记录</div>"}
    </section>`;
}

function renderMain(detail) {
  return `
    <main class="history-detail">
      <a class="history-detail__back" href="./history.html"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i><span>返回历史列表</span></a>
      ${renderCaseHeader(detail)}
      ${renderReviewCard(detail.review)}
      ${renderTranscript(detail)}
    </main>`;
}

// 「评分中」轮询:评分由后端在会话结束时异步生成,页面打开时可能还没出结果。
const POLL_MS = 4000;
const POLL_MAX = 15;
let pollTries = 0;

function scheduleReviewPoll() {
  if (pollTries >= POLL_MAX) return;
  pollTries += 1;
  setTimeout(async () => {
    try {
      const detail = await getHistory(sessionId);
      if (detail.review?.status === "pending") {
        scheduleReviewPoll();
        return;
      }
      $app.innerHTML = `${renderHeader()}${renderMain(detail)}`;
    } catch (err) {
      // 轮询失败静默忽略,页面保留「评分中」文案
    }
  }, POLL_MS);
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
    $app.innerHTML = `${renderHeader()}${renderMain(detail)}`;
    if (detail.review?.status === "pending") scheduleReviewPoll();
  } catch (err) {
    $app.innerHTML = `${renderHeader()}<div class="loading" style="color:#fca5a5;">${escapeHtml(err.message)}</div>`;
  }
}

init();