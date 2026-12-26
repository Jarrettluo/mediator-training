// 案例选择页逻辑
import { listCases, createSession } from "../api.js?v=v0.0.18-20261226";
import { icon, brandMark } from "../icons.js?v=v0.0.18-20261226";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.18-20261226";
import { toast, skeletonCards, setCardBusy } from "../ui.js?v=v0.0.18-20261226";

const $app = document.getElementById("app");

function renderShell() {
  return `
    <div class="top-bar">
      <div class="brand">
        <span class="brand__mark" aria-hidden="true">${brandMark({ size: 24 })}</span>
        <div>
          <div class="brand__eyebrow">MEDIATION LAB</div>
          <div class="brand__name">调解员训练</div>
        </div>
      </div>
      <div class="top-bar__actions">
        <div class="top-bar__pill">
          <a class="top-bar__icon-btn" href="./history.html" aria-label="训练历史">${icon("history", { size: 22 })}</a>
          <a class="top-bar__icon-btn" href="./settings.html" aria-label="系统设置">${icon("settings", { size: 22 })}</a>
        </div>
      </div>
    </div>
    <main class="home-content">
      <section class="home-hero">
        <div class="home-hero__eyebrow">AI REALTIME MEDIATION</div>
        <h1 class="home-hero__title">在真实对话中，提升专业调解能力</h1>
        <p class="home-hero__summary">选择案例，与消费者和经营者进行实时语音调解训练。</p>
      </section>
      <div class="section-heading">
        <div>
          <div class="section-heading__eyebrow">Training cases</div>
          <h2 class="section-heading__title">训练案例</h2>
        </div>
        <span class="section-heading__count" id="case-count"></span>
      </div>
      <div class="case-list" id="case-list">
        ${skeletonCards(2)}
      </div>
    </main>
  `;
}

function renderCase(c, i) {
  const diffClass = `case-card__difficulty case-card__difficulty--${c.difficulty}`;
  const num = String(i + 1).padStart(2, "0");
  const names = (c.npc_names || []).slice(0, 2);
  const avatars = names
    .map((n, k) => `<span class="case-card__avatar case-card__avatar--${k}">${escapeHtml(String(n).slice(0, 1))}</span>`)
    .join("");
  const roles = names.map(escapeHtml).join(" · ");
  const tags = (c.tags || []).slice(0, 3).map((t) => `#${escapeHtml(t)}`).join("  ");
  return `
    <a class="case-card" href="#" data-case-id="${escapeHtml(c.case_id)}">
      <span class="case-card__glow" aria-hidden="true"></span>
      <div class="case-card__top">
        <span class="case-card__index" aria-hidden="true">${num}</span>
        <span class="${diffClass}">${escapeHtml(c.difficulty_label)}</span>
      </div>
      <div class="case-card__eyebrow">CASE ${num} · 约 ${escapeHtml(c.estimated_minutes)} 分钟</div>
      <div class="case-card__title">${escapeHtml(c.title)}</div>
      <div class="case-card__summary">${escapeHtml(c.summary)}</div>
      ${tags ? `<div class="case-card__tags">${tags}</div>` : ""}
      <div class="case-card__foot">
        <div class="case-card__proof">
          <span class="case-card__avatars" aria-hidden="true">${avatars}</span>
          <span class="case-card__roles">${roles}</span>
        </div>
        <span class="case-card__cta">开始调解${icon("arrow-right", { size: 15 })}</span>
      </div>
    </a>
  `;
}

function escapeHtml(s) {
  if (s == null) return "";
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function errorHtml(message) {
  return `
    <div class="empty">
      <div class="empty__icon">${icon("triangle-alert", { size: 22 })}</div>
      <div class="empty__title">案例加载失败</div>
      <div class="empty__hint">${escapeHtml(message || "请检查网络后重试")}</div>
      <button class="empty__action" id="retry-load" type="button">${icon("rotate-ccw")}<span>重试</span></button>
    </div>`;
}

/* 进入训练：整卡转圈（不是整页白屏），失败回滚并说明原因 */
$app.addEventListener("click", async (e) => {
  const card = e.target.closest && e.target.closest(".case-card");
  if (!card) return;
  e.preventDefault();
  if (card.classList.contains("is-loading")) return;

  const caseId = card.dataset.caseId;
  setCardBusy(card, true);
  try {
    const { session_id } = await createSession(caseId);
    window.location.href = `./session.html?session_id=${encodeURIComponent(session_id)}`;
  } catch (err) {
    setCardBusy(card, false);
    toast(err.message || "创建训练失败，请重试", { kind: "error" });
  }
});

async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  $app.innerHTML = renderShell();
  try {
    const cases = await listCases();
    const $list = document.getElementById("case-list");
    document.getElementById("case-count").textContent = `${cases.length} 个可用案例`;
    if (cases.length === 0) {
      $list.innerHTML = `
        <div class="empty">
          <div class="empty__icon">${icon("folder-open", { size: 22 })}</div>
          <div class="empty__title">还没有可用案例</div>
          <div class="empty__hint">请管理员在设置页导入剧本后再开始训练</div>
        </div>`;
      return;
    }
    $list.innerHTML = cases.map(renderCase).join("");
  } catch (err) {
    document.getElementById("case-list").innerHTML = errorHtml(err.message);
    const retry = document.getElementById("retry-load");
    if (retry) retry.addEventListener("click", () => init());
  }
}

init();
