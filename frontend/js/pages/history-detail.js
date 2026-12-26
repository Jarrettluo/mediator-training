import { getHistory } from "../api.js?v=v0.0.8-20261226";
import { icon } from "../icons.js?v=v0.0.8-20261226";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.8-20261226";
import { clampScore, reviewBadge } from "../score.js?v=v0.0.8-20261226";
import { formatUtcTimestamp } from "../time.js?v=v0.0.8-20261226";
import { skeletonCards } from "../ui.js?v=v0.0.8-20261226";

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
      <div class="top-bar__title">${icon("file-text", { size: 20 })}<span>训练详情</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./history.html" aria-label="返回历史">${icon("history")}<span>历史</span></a>
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页">${icon("home")}<span>首页</span></a>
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
            ${icon(badge.icon)}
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
        ${icon(badge.icon)}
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
      <a class="history-detail__back" href="./history.html">${icon("arrow-left")}<span>返回历史列表</span></a>
      ${renderCaseHeader(detail)}
      <div id="review-host">${renderReviewCard(detail.review)}</div>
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
      // 只换评审卡：整页重渲染会丢滚动位置、还闪一下
      const host = document.getElementById("review-host");
      if (host) host.innerHTML = renderReviewCard(detail.review);
      else $app.innerHTML = `${renderHeader()}${renderMain(detail)}`;
    } catch (err) {
      // 轮询失败静默忽略,页面保留「评分中」文案
    }
  }, POLL_MS);
}

function renderLoading() {
  return `
    <main class="history-detail">
      ${skeletonCards(3)}
    </main>`;
}

function renderProblem(title, hint, withRetry = false) {
  return `
    <main class="history-detail">
      <div class="empty">
        <div class="empty__icon">${icon("triangle-alert", { size: 22 })}</div>
        <div class="empty__title">${escapeHtml(title)}</div>
        <div class="empty__hint">${escapeHtml(hint)}</div>
        ${withRetry ? `<button class="empty__action" id="retry-detail" type="button">${icon("rotate-ccw")}<span>重试</span></button>` : ""}
      </div>
      <a class="history-detail__back" href="./history.html">${icon("arrow-left")}<span>返回历史列表</span></a>
    </main>`;
}

async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  if (!sessionId) {
    $app.innerHTML = `${renderHeader()}${renderProblem("缺少训练记录编号", "链接里没有 session_id，请从历史列表重新进入")}`;
    return;
  }
  $app.innerHTML = `${renderHeader()}${renderLoading()}`;
  try {
    const detail = await getHistory(sessionId);
    $app.innerHTML = `${renderHeader()}${renderMain(detail)}`;
    if (detail.review?.status === "pending") scheduleReviewPoll();
  } catch (err) {
    $app.innerHTML = `${renderHeader()}${renderProblem("加载失败", err.message || "请检查网络后重试", true)}`;
    const retry = document.getElementById("retry-detail");
    if (retry) retry.addEventListener("click", () => init());
  }
}

init();