import { getHistory } from "../api.js?v=v0.0.12-20261226";
import { icon } from "../icons.js?v=v0.0.12-20261226";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.12-20261226";
import { clampScore, reviewBadge } from "../score.js?v=v0.0.12-20261226";
import { formatUtcTimestamp } from "../time.js?v=v0.0.12-20261226";
import { skeletonCards } from "../ui.js?v=v0.0.12-20261226";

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

/* ============ 对话记录 ============ */

// "调解员" 没有头像也不显示名字前的前缀（右边蓝气泡本身就是"我"）
const MEDIATOR_LABEL = "调解员";

/** npc_id → 角色元信息（名字/身份/头像）。案例被删过时可能是空数组。 */
function npcMap(detail) {
  const map = new Map();
  for (const n of detail.npcs || []) map.set(n.npc_id, n);
  return map;
}

/** 这条消息属于哪个"对话对象"（consumer / operator）——调解员要按 npc_id 归到对面那个人。 */
function pocketOf(entry) {
  if (entry.role === "mediator") return entry.npc_id || "";
  return entry.role;
}

function whoOf(entry, npcs) {
  if (entry.role === "mediator") return { name: MEDIATOR_LABEL, role: "", avatar: "" };
  const npc = npcs.get(entry.role);
  return {
    name: (npc && (npc.role_label || npc.name)) || roleLabels[entry.role] || entry.role,
    role: (npc && (npc.display_name || "")) || roleLabels[entry.role] || "",
    avatar: (npc && npc.avatar) || "",
  };
}

function entryHtml(entry, npcs, prev) {
  const who = whoOf(entry, npcs);
  // 同一角色连着说（且同一个对话对象）→ 省略头像与名字，读起来像对话
  const continued = !!prev && prev.role === entry.role && pocketOf(prev) === pocketOf(entry);
  const pocket = pocketOf(entry);
  const target = entry.role === "mediator" && pocket
    ? `<span class="transcript-msg__target">对${escapeHtml((npcs.get(pocket) || {}).role_label || (npcs.get(pocket) || {}).name || roleLabels[pocket] || pocket)}说</span>`
    : "";

  const avatar = entry.role === "mediator"
    ? ""
    : `<div class="transcript-avatar" aria-hidden="true">${
        who.avatar
          ? `<img src="${escapeHtml(who.avatar)}" alt="" loading="lazy" onerror="this.remove()">`
          : escapeHtml(who.name.slice(0, 1))
      }</div>`;

  return `
    <div class="transcript-detail-entry transcript-detail-entry--${escapeHtml(entry.role)}${continued ? " transcript-detail-entry--continued" : ""}" data-pocket="${escapeHtml(pocket)}">
      ${avatar}
      <div class="transcript-msg">
        <div class="transcript-msg__who">
          <span>${escapeHtml(who.name)}</span>
          ${who.role && who.role !== who.name ? `<span class="transcript-msg__role">${escapeHtml(who.role)}</span>` : ""}
          ${target}
        </div>
        <div class="transcript-msg__text">${escapeHtml(entry.text)}</div>
      </div>
    </div>`;
}

/** 把对话记录拼成纯文本（复制用）：`王女士（消费者）：……` */
function transcriptPlainText(detail) {
  const npcs = npcMap(detail);
  const lines = [];
  for (const e of detail.transcript || []) {
    const who = whoOf(e, npcs);
    const tag = !e.role || e.role === "mediator" ? "调解员" : `${who.name}（${who.role || who.name}）`;
    lines.push(`${tag}：${String(e.text || "").trim()}`);
  }
  return lines.join("\n");
}

function renderTranscript(detail) {
  const entries = detail.transcript || [];
  const npcs = npcMap(detail);
  const npcCount = (detail.npcs || []).length;

  const filters = npcCount > 1 && entries.length
    ? `<div class="transcript__filters" role="tablist" aria-label="按对话对象筛选">
         <button class="transcript__filter is-active" data-pocket="all" type="button" role="tab" aria-selected="true">全部 ${entries.length}</button>
         ${(detail.npcs || []).map((n) => {
           const count = entries.filter((e) => pocketOf(e) === n.npc_id).length;
           return `<button class="transcript__filter" data-pocket="${escapeHtml(n.npc_id)}" type="button" role="tab" aria-selected="false">${escapeHtml(n.role_label || n.name)} ${count}</button>`;
         }).join("")}
       </div>`
    : "";

  const body = entries.length
    ? `<div class="transcript__list" id="transcript-list">${entries
        .map((e, i) => entryHtml(e, npcs, i > 0 ? entries[i - 1] : null))
        .join("")}</div>`
    : `<div class="empty">
         <div class="empty__icon">${icon("messages", { size: 22 })}</div>
         <div class="empty__title">这次训练没有留下对话</div>
         <div class="empty__hint">可能还没开口就结束了，回首页选个案例再练一次</div>
       </div>`;

  return `
    <section class="history-detail__transcript">
      <div class="transcript__head">
        <div>
          <div class="transcript__title">对话记录</div>
          <div class="transcript__sub">${entries.length ? `${entries.length} 条${detail.current_round ? ` · 共 ${detail.current_round} 回合` : ""}` : "暂无对话"}</div>
        </div>
        ${entries.length ? `<button class="transcript__copy" id="transcript-copy" type="button">${icon("clipboard-copy")}<span>复制全文</span></button>` : ""}
      </div>
      ${filters}
      ${body}
    </section>`;
}

/** 对话记录交互：复制全文、按角色筛选。 */
function bindTranscript(detail) {
  const copyBtn = document.getElementById("transcript-copy");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const text = transcriptPlainText(detail);
      const ok = await copyText(text);
      copyBtn.classList.toggle("is-copied", ok);
      copyBtn.querySelector("span") && (copyBtn.querySelector("span").textContent = ok ? "已复制" : "复制失败");
      setTimeout(() => {
        copyBtn.classList.remove("is-copied");
        const span = copyBtn.querySelector("span");
        if (span) span.textContent = "复制全文";
      }, 1600);
    });
  }

  const filters = document.querySelectorAll(".transcript__filter");
  if (!filters.length) return;
  filters.forEach((btn) => {
    btn.addEventListener("click", () => {
      const pocket = btn.dataset.pocket;
      filters.forEach((b) => {
        const on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      const list = document.getElementById("transcript-list");
      if (!list) return;
      // 重新渲染而不是 display:none —— 「连续发言省略头像」要在筛选后重新判断
      const rows = (detail.transcript || []).filter((e) => pocket === "all" || pocketOf(e) === pocket);
      list.innerHTML = rows
        .map((e, i) => entryHtml(e, npcMap(detail), i > 0 ? rows[i - 1] : null))
        .join("");
    });
  });
}

/** 复制到剪贴板；微信 webview 里 clipboard 可能被拒，退回 execCommand。 */
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* 落到下面的兜底 */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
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
      else {
        $app.innerHTML = `${renderHeader()}${renderMain(detail)}`;
        bindTranscript(detail);
      }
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
    bindTranscript(detail);
    if (detail.review?.status === "pending") scheduleReviewPoll();
  } catch (err) {
    $app.innerHTML = `${renderHeader()}${renderProblem("加载失败", err.message || "请检查网络后重试", true)}`;
    const retry = document.getElementById("retry-detail");
    if (retry) retry.addEventListener("click", () => init());
  }
}

init();