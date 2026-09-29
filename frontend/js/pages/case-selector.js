// 案例选择页逻辑
import { listCases, createSession, logout } from "../api.js";
import { ensureAuthed } from "../auth-guard.js";

const $app = document.getElementById("app");

function renderShell() {
  return `
    <div class="top-bar">
      <div class="brand">
        <span class="brand__mark" aria-hidden="true"><i class="fa-solid fa-scale-balanced"></i></span>
        <div>
          <div class="brand__eyebrow">MEDIATION LAB</div>
          <div class="brand__name">调解员训练</div>
        </div>
      </div>
      <div class="top-bar__actions">
        <button class="top-bar__btn" id="logout-btn" aria-label="退出登录" type="button"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i><span>退出</span></button>
        <a class="top-bar__btn" href="./history.html" aria-label="训练历史"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>历史</span></a>
        <a class="top-bar__btn" href="./settings.html" aria-label="系统设置"><i class="fa-solid fa-gear" aria-hidden="true"></i><span>设置</span></a>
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
        <div class="loading"><div class="loading__spinner"></div><span>加载案例...</span></div>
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
        <span class="case-card__meta-item"><i class="fa-regular fa-clock" aria-hidden="true"></i> 约 ${escapeHtml(c.estimated_minutes)} 分钟</span>
        ${(c.tags || []).map(t => `<span class="case-card__tag">${escapeHtml(t)}</span>`).join("")}
      </div>
      <div class="case-card__npcs"><i class="fa-solid fa-user-group" aria-hidden="true"></i>参与角色：${(c.npc_names || []).map(escapeHtml).join("、")}</div>
    </a>
  `;
}

function escapeHtml(s) {
  if (s == null) return "";
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  $app.innerHTML = renderShell();
  document.getElementById("logout-btn").addEventListener("click", async () => {
    await logout();
    window.location.href = "./login.html";
  });
  try {
    const cases = await listCases();
    const $list = document.getElementById("case-list");
    document.getElementById("case-count").textContent = `${cases.length} 个可用案例`;
    if (cases.length === 0) {
      $list.innerHTML = '<div class="loading">暂无可用案例</div>';
      return;
    }
    $list.innerHTML = cases.map(renderCase).join("");

    $list.addEventListener("click", async (e) => {
      const card = e.target.closest(".case-card");
      if (!card) return;
      e.preventDefault();
      const caseId = card.dataset.caseId;
      card.style.opacity = "0.6";
      card.style.pointerEvents = "none";
      try {
        const { session_id } = await createSession(caseId);
        window.location.href = `./session.html?session_id=${encodeURIComponent(session_id)}`;
      } catch (err) {
        alert("创建训练失败：" + err.message);
        card.style.opacity = "1";
        card.style.pointerEvents = "auto";
      }
    });
  } catch (err) {
    document.getElementById("case-list").innerHTML = `
      <div class="loading" style="color: #fca5a5;">加载失败：${escapeHtml(err.message)}</div>
    `;
  }
}

init();
