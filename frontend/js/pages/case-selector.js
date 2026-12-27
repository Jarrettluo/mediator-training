// 案例选择页逻辑
import { listCases, createSession } from "../api.js?v=v0.0.30-20261227";
import { icon, brandMark } from "../icons.js?v=v0.0.30-20261227";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.30-20261227";
import { toast, skeletonCards, setCardBusy } from "../ui.js?v=v0.0.30-20261227";

const $app = document.getElementById("app");

// hero 卡右上角的波形装饰（14 根竖条，高度错落）
const WAVE_BARS = [7, 13, 21, 30, 17, 25, 34, 19, 11, 23, 31, 15, 9, 5]
  .map((h) => `<i style="--h:${h}px"></i>`)
  .join("");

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
        <span class="home-hero__glow" aria-hidden="true"></span>
        <div class="home-hero__top">
          <div class="home-hero__eyebrow"><span class="home-hero__dot" aria-hidden="true"></span>AI REALTIME MEDIATION</div>
          <span class="home-hero__wave" aria-hidden="true">${WAVE_BARS}</span>
        </div>
        <h1 class="home-hero__title">在<em>真实对话</em>中，提升专业调解能力</h1>
        <p class="home-hero__summary">选择案例，与消费者和经营者进行实时语音调解训练。</p>
        <div class="home-hero__chips">
          <span class="home-hero__chip">${icon("mic", { size: 13 })}实时语音</span>
          <span class="home-hero__chip">${icon("users-round", { size: 13 })}双 AI 角色</span>
          <span class="home-hero__chip">${icon("medal", { size: 13 })}四维评分</span>
        </div>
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

function renderCase(c) {
  const diffClass = `case-card__difficulty case-card__difficulty--${c.difficulty}`;
  return `
    <a class="case-card" href="#" data-case-id="${escapeHtml(c.case_id)}">
      <div class="case-card__header">
        <div class="case-card__title">${escapeHtml(c.title)}</div>
        <div class="${diffClass}">${escapeHtml(c.difficulty_label)}</div>
      </div>
      <div class="case-card__summary">${escapeHtml(c.summary)}</div>
      <div class="case-card__meta">
        <span class="case-card__meta-item">${icon("clock")} 约 ${escapeHtml(c.estimated_minutes)} 分钟</span>
        ${(c.tags || []).map(t => `<span class="case-card__tag">${escapeHtml(t)}</span>`).join("")}
      </div>
      <div class="case-card__npcs">${icon("users-round")}参与角色：${(c.npc_names || []).map(escapeHtml).join("、")}</div>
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

/* ⚠️ iOS Safari「返回」会把首页从 bfcache 里整页还原 —— 还原的就是点卡片那一刻的 DOM，
   卡片上的 .is-loading（转圈）还在，于是回来一直转圈。
   离开前先摘掉，还原后再兜一次；顺带 intervals 里再加一层兜底超时。 */
function clearBusyCards() {
  document.querySelectorAll(".case-card.is-loading").forEach((el) => setCardBusy(el, false));
}
window.addEventListener("pagehide", clearBusyCards);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) clearBusyCards();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) clearBusyCards();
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
