// 用户渲染工具（纯函数，无内置数据）。
// 管理中心(admin)与用户详情页(user-detail)共用；历史卡片渲染也集中在此，
// 保证两处与 history.js 的卡片样式一致。数据来自 /api/users、/api/history。
import { reviewBadge } from "./score.js?v=v0.0.30-20261227";
import { icon } from "./icons.js?v=v0.0.30-20261227";
import { formatUtcTimestamp, toUtcDate } from "./time.js?v=v0.0.30-20261227";

// ============ 工具 ============

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function maskPhone(phone) {
  const p = String(phone);
  return p.length >= 7 ? `${p.slice(0, 3)}****${p.slice(-4)}` : p;
}

export function avatarInitial(u) {
  return u.nickname ? u.nickname[0] : String(u.phone).slice(-2);
}

export function avatarIndex(phone) {
  return [...String(phone)].reduce((a, c) => a + (Number(c) || 0), 0) % 6;
}

// 真实相对时间（去掉演示版的硬编码 9/30 特判）：基于 Date 差值计算。
export function relTime(ts) {
  const d = toUtcDate(ts);
  if (!d) return "—";
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} 天前`;
  return formatUtcTimestamp(ts).slice(0, 10);
}

function summaryOneLine(s) {
  if (!s) return "";
  const t = String(s).trim();
  return t.length > 40 ? `${t.slice(0, 40)}…` : t;
}

// ============ 历史卡片（复用 history.css 的评分条） ============

export function reviewRailHtml(item) {
  const badge = reviewBadge(item.review_status, item.score);
  const scoreHtml = badge.score != null
    ? `<span class="history-item__rail-score">${badge.score}</span>`
    : "";
  return `
    <div class="history-item__rail history-item__rail--${badge.tone}">
      ${icon(badge.icon, { cls: "history-item__rail-icon" })}
      ${scoreHtml}
      <span class="history-item__rail-label">${escapeHtml(badge.label)}</span>
    </div>`;
}

export function historyCardHtml(item, { showTrainer = false, trainerLabel = "" } = {}) {
  const summary = summaryOneLine(item.case_summary);
  const trainer = showTrainer ? `${escapeHtml(trainerLabel)} · ` : "";
  const time = formatUtcTimestamp(item.started_at);
  return `
    <a class="history-item" href="./history-detail.html?session_id=${encodeURIComponent(item.session_id)}">
      <div class="history-item__body">
        <div class="history-item__title">${escapeHtml(item.case_title || item.case_id)}</div>
        ${summary ? `<div class="history-item__summary">${escapeHtml(summary)}</div>` : ""}
        <div class="history-item__meta">
          <span>${trainer}${escapeHtml(time)}</span>
          ${item.difficulty_label ? `<span class="history-item__tag">${escapeHtml(item.difficulty_label)}</span>` : ""}
        </div>
      </div>
      ${reviewRailHtml(item)}
    </a>`;
}