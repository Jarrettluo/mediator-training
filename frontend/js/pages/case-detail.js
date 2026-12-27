// 剧本详情页 —— 从设置页「剧本列表」点整卡进入（?case_id=）。
// 原来的「查看」是弹窗，热区只有那个小按钮；现在整张卡都是热区、跳独立页面。
// 删除不放在列表里（容易误触），挪到本页最底部，并且要点两次确认才真的删。
import { getCase, deleteCase } from "../api.js?v=v0.0.36-20261227";
import { icon } from "../icons.js?v=v0.0.36-20261227";
import { requireAdmin } from "../auth-guard.js?v=v0.0.36-20261227";
import { toast, confirmDialog, setBusy, skeletonCards } from "../ui.js?v=v0.0.36-20261227";

const $app = document.getElementById("app");
// 性别标签（与后端 npc_appearance.GENDER_LABELS 对齐）；音色由性别决定，展示出来便于核对配置
const GENDER_LABELS = { male: "男", female: "女" };
const caseId = new URLSearchParams(window.location.search).get("case_id");

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function formatDate(sqliteTs) {
  if (!sqliteTs) return "—";
  const m = String(sqliteTs).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : String(sqliteTs);
}

function renderHeader() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">
        <a class="cd-back" href="./settings.html" aria-label="返回设置">${icon("arrow-left", { size: 20 })}</a>
        <span>剧本详情</span>
      </div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页">${icon("home")}<span>首页</span></a>
      </div>
    </div>`;
}

function npcHtml(n) {
  // 和对话记录页同一套取名：主标题用 role_label(「王女士」)，副标题用 display_name(「消费者」)
  const name = n.role_label || n.name || n.npc_id;
  const role = n.display_name || n.role_label || n.npc_id;
  const avatar = n.avatar
    ? `<img src="${escapeHtml(n.avatar)}" alt="" loading="lazy" onerror="this.parentNode.textContent='${escapeHtml(String(name).slice(0, 1))}'">`
    : escapeHtml(String(name).slice(0, 1));
  return `
    <section class="cd-npc">
      <div class="cd-npc__head">
        <div class="cd-npc__avatar" aria-hidden="true">${avatar}</div>
        <div class="cd-npc__who">
          <div class="cd-npc__name">${escapeHtml(name)}</div>
          <div class="cd-npc__role">${escapeHtml(role)}</div>
        </div>
      </div>
      <div class="cd-npc__fields">
        <div class="cd-field">
          <span class="cd-field__label">性别 · 音色</span>
          ${escapeHtml(GENDER_LABELS[n.gender] || "—")}${n.voice ? " · " + escapeHtml(n.voice) : ""}
        </div>
        <div class="cd-field">
          <span class="cd-field__label">初始诉求</span>
          ${escapeHtml(n.initial_demand || "—")}
        </div>
        <div class="cd-field">
          <span class="cd-field__label">硬底线</span>
          ${escapeHtml(n.bottom_line || "—")}
        </div>
      </div>
    </section>`;
}

function renderMain(detail) {
  const isSeed = detail.source === "seed";
  const badge = isSeed
    ? '<span class="case-chip case-chip--seed">内置</span>'
    : '<span class="case-chip case-chip--imported">上传</span>';
  const tags = (detail.tags || []).length ? escapeHtml(detail.tags.join("、")) : "—";
  return `
    <main class="case-detail">
      <section class="cd-head">
        <h1 class="cd-title">${escapeHtml(detail.title)}${badge}</h1>
        <p class="cd-summary">${escapeHtml(detail.summary)}</p>
        <dl class="cd-meta">
          <dt>难度</dt><dd>${escapeHtml(detail.difficulty_label || "—")}</dd>
          <dt>预计时长</dt><dd>${escapeHtml(detail.estimated_minutes ?? "—")} 分钟</dd>
          <dt>标签</dt><dd>${tags}</dd>
          <dt>来源</dt><dd>${isSeed ? "内置剧本" : "上传"}</dd>
          <dt>上传人</dt><dd>${escapeHtml(detail.uploaded_by || (isSeed ? "内置" : "—"))}</dd>
          <dt>更新时间</dt><dd>${formatDate(detail.updated_at)}</dd>
        </dl>
      </section>
      <h2 class="cd-section-title">双方角色</h2>
      <div class="cd-npcs">${(detail.npcs || []).map(npcHtml).join("")}</div>
      <div class="cd-danger-zone">
        <button class="cd-danger" id="cd-delete" type="button">${icon("trash")}<span>删除剧本</span></button>
        <p class="cd-danger-hint">删除后不可恢复${isSeed ? "；内置剧本会在下次服务重启时自动重新导入" : ""}。</p>
      </div>
    </main>`;
}

function renderEmpty(title, hint) {
  return `
    <main class="case-detail">
      <div class="empty">
        <div class="empty__icon">${icon("file-text", { size: 22 })}</div>
        <div class="empty__title">${escapeHtml(title)}</div>
        <div class="empty__hint">${escapeHtml(hint)}</div>
        <a class="empty__action" href="./settings.html">${icon("arrow-left")}<span>返回设置</span></a>
      </div>
    </main>`;
}

async function doDelete(btn, detail) {
  // 第一次警告：说清楚删什么
  const first = await confirmDialog({
    title: "删除剧本？",
    bodyHtml: `<p>将删除「<strong>${escapeHtml(detail.title)}</strong>」以及它的双方角色设定。</p>`,
    confirmLabel: "继续",
    cancelLabel: "取消",
    danger: true,
  });
  if (!first) return;

  // 第二次警告：强调不可恢复，必须再点一次
  const second = await confirmDialog({
    title: "再次确认删除",
    bodyHtml: `<p>此操作<strong>不可恢复</strong>，删除后该剧本无法再用于训练。</p>`
      + (detail.source === "seed" ? '<p class="cd-dialog-hint">内置剧本会在下次服务重启时自动重新导入。</p>' : ""),
    confirmLabel: "永久删除",
    cancelLabel: "我再想想",
    danger: true,
  });
  if (!second) return;

  setBusy(btn, true, "删除中");
  try {
    await deleteCase(detail.case_id);
    try { sessionStorage.setItem("cd-deleted", detail.title || ""); } catch (_) { /* 隐私模式 */ }
    window.location.replace("./settings.html");
  } catch (err) {
    setBusy(btn, false);
    toast("删除失败，请稍后再试", { kind: "error" });
  }
}

async function init() {
  const user = await requireAdmin();
  if (!user) return;
  if (!caseId) {
    $app.innerHTML = `${renderHeader()}${renderEmpty("缺少剧本编号", "请从设置页的剧本列表点进来")}`;
    return;
  }
  $app.innerHTML = `${renderHeader()}<main class="case-detail">${skeletonCards(3)}</main>`;

  let detail;
  try {
    detail = await getCase(caseId);
  } catch (err) {
    $app.innerHTML = `${renderHeader()}${renderEmpty("剧本加载失败", "可能已被删除，或网络暂时不通")}`;
    return;
  }

  $app.innerHTML = `${renderHeader()}${renderMain(detail)}`;
  const del = document.getElementById("cd-delete");
  if (del) del.addEventListener("click", () => doDelete(del, detail));
}

init();
