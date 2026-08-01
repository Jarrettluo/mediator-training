// 案例选择页逻辑
import { listCases, createSession } from "../api.js";

const $app = document.getElementById("app");

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">📋 调解员训练</div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./history.html">历史</a>
        <a class="top-bar__btn" href="./settings.html">设置</a>
      </div>
    </div>
    <div class="case-list" id="case-list">
      <div class="loading"><div class="loading__spinner"></div>加载案例...</div>
    </div>
  `;
}

function renderCase(c) {
  const diffClass = `case-card__difficulty case-card__difficulty--${c.difficulty}`;
  return `
    <a class="case-card" data-case-id="${c.case_id}">
      <div class="case-card__header">
        <div class="case-card__title">${escapeHtml(c.title)}</div>
        <div class="${diffClass}">${escapeHtml(c.difficulty_label)}</div>
      </div>
      <div class="case-card__summary">${escapeHtml(c.summary)}</div>
      <div class="case-card__meta">
        <span>⏱ 约 ${c.estimated_minutes} 分钟</span>
        ${(c.tags || []).map(t => `<span class="case-card__tag">${escapeHtml(t)}</span>`).join("")}
      </div>
      <div class="case-card__npcs">NPC: ${(c.npc_names || []).map(escapeHtml).join("、")}</div>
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
  $app.innerHTML = renderShell();
  try {
    const cases = await listCases();
    const $list = document.getElementById("case-list");
    if (cases.length === 0) {
      $list.innerHTML = '<div class="loading">暂无可用案例</div>';
      return;
    }
    $list.innerHTML = cases.map(renderCase).join("");

    // 绑定点击:创建 session,跳转到训练页
    $list.addEventListener("click", async (e) => {
      const card = e.target.closest(".case-card");
      if (!card) return;
      e.preventDefault();
      const caseId = card.dataset.caseId;
      card.style.opacity = "0.6";
      card.style.pointerEvents = "none";
      try {
        const { session_id } = await createSession(caseId);
        window.location.href = `./session.html?session_id=${session_id}`;
      } catch (err) {
        alert("创建训练失败: " + err.message);
        card.style.opacity = "1";
        card.style.pointerEvents = "auto";
      }
    });
  } catch (err) {
    document.getElementById("case-list").innerHTML = `
      <div class="loading" style="color: var(--color-mic);">加载失败: ${escapeHtml(err.message)}</div>
    `  ;
  }
}

init();
