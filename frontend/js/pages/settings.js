// 设置页 - API 状态、缓存清理、版本信息、案例库导入
import { logout, parseCase, createCase, listCases, getCase, deleteCase, health } from "../api.js?v=v0.0.10-20261226";
import { icon } from "../icons.js?v=v0.0.10-20261226";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.10-20261226";
import { APP_VERSION } from "../version.js?v=v0.0.10-20261226";
import { toast, confirmDialog, setBusy, skeletonCards } from "../ui.js?v=v0.0.10-20261226";

const $app = document.getElementById("app");
const DIFFICULTY_LABELS = { beginner: "初级", intermediate: "中级", advanced: "高级" };

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, "&quot;");
}

function renderShell(user) {
  return `
    <div class="top-bar">
      <div class="top-bar__title">${icon("settings", { size: 20 })}<span>设置</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页">${icon("home")}<span>首页</span></a>
      </div>
    </div>
    <main class="settings">
      ${user.role === "admin" ? `
      <section class="settings__group">
        <h3>案例库 · 导入剧本</h3>
        <div class="import-box">
          <p class="import-hint">粘贴一份消费纠纷案情剧本，AI 解析成结构化案例，预览确认后入库。</p>
          <textarea id="import-text" class="import-textarea" rows="6" placeholder="粘贴剧本原文…"></textarea>
          <div class="import-actions">
            <label class="settings__btn settings__btn--file" for="import-file">
              ${icon("folder-open")}<span>读取文件</span>
            </label>
            <input type="file" id="import-file" accept=".txt,.md,text/plain,text/markdown" hidden>
            <button class="settings__btn" id="import-parse" type="button">解析</button>
          </div>
          <div class="import-status" id="import-status" hidden></div>
        </div>
        <div id="import-preview" hidden></div>
      </section>
      <section class="settings__group">
        <h3>案例库 · 剧本列表</h3>
        <div class="case-list" id="case-list">${skeletonCards(2)}</div>
      </section>
      ` : ""}
      <section class="settings__group">
        <h3>服务状态</h3>
        <div class="settings__item">
          <span class="settings__label">后端服务</span>
          <span class="settings__value" id="health-status">检查中...</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">实时语音</span>
          <span class="settings__value" id="voice-status">检查中...</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">AI 评分</span>
          <span class="settings__value" id="llm-status">检查中...</span>
        </div>
      </section>
      <section class="settings__group">
        <h3>关于应用</h3>
        <p class="settings__about">调解员训练系统 —— 通过 AI NPC 实时语音角色扮演，训练消费纠纷调解技能。</p>
        <div class="settings__item">
          <span class="settings__label">应用名称</span>
          <span class="settings__value">调解员训练系统</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">版本</span>
          <span class="settings__value">${APP_VERSION}</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">实时语音引擎</span>
          <span class="settings__value">阿里云 Qwen-Audio Realtime</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">AI 评分引擎</span>
          <span class="settings__value">LLM 文本评审</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">本地缓存</span>
          <button class="settings__btn settings__btn--danger" id="clear-cache" type="button">清除缓存</button>
        </div>
        <p class="settings__disclaimer">仅用于模拟训练，不构成法律建议。</p>
      </section>
      <section class="settings__group">
        <h3>账号</h3>
        <div class="settings__item">
          <span class="settings__label">当前登录</span>
          <button class="settings__btn settings__btn--danger" id="logout-btn" type="button">退出登录</button>
        </div>
        ${user.role === "admin" ? `
        <div class="settings__item">
          <span class="settings__label">管理中心</span>
          <a class="settings__btn" href="./admin.html">进入管理</a>
        </div>` : ""}
      </section>
    </main>
  `;
}

function markStatus(id, text, ok) {
  const el = document.getElementById(id);
  el.textContent = text;
  el.classList.add(ok ? "settings__value--ok" : "settings__value--error");
}

async function checkHealth() {
  try {
    const data = await health();
    markStatus("health-status", "正常", true);
    markStatus("voice-status", data.dashscope_configured ? "已配置" : "未配置", data.dashscope_configured);
    markStatus("llm-status", data.llm_configured ? "已配置" : "未配置", data.llm_configured);
  } catch (err) {
    markStatus("health-status", "异常", false);
    markStatus("voice-status", "未知", false);
    markStatus("llm-status", "未知", false);
  }
}

function formatDate(sqliteTs) {
  if (!sqliteTs) return "—";
  const m = String(sqliteTs).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : String(sqliteTs);
}

function caseItem(c) {
  const isSeed = c.source === "seed";
  const badge = isSeed
    ? '<span class="case-chip case-chip--seed">内置</span>'
    : '<span class="case-chip case-chip--imported">上传</span>';
  const tagsHtml = (c.tags || []).length
    ? `<span class="case-chip">${escapeHtml(c.tags.join(" · "))}</span>`
    : "";
  return `
    <div class="case-list__item">
      <div class="case-list__main">
        <div class="case-list__title">${escapeHtml(c.title)}${badge}</div>
        <div class="case-list__summary">${escapeHtml(c.summary)}</div>
        <div class="case-list__meta">
          <span>${isSeed ? "内置剧本" : "上传人：" + escapeHtml(c.uploaded_by || "—")}</span>
          <span>更新 ${formatDate(c.updated_at || c.created_at)}</span>
          ${tagsHtml}
        </div>
      </div>
      <div class="case-list__actions">
        <button class="case-list__btn" data-action="view" data-case-id="${escapeAttr(c.case_id)}" type="button">查看</button>
        <button class="case-list__btn case-list__btn--danger" data-action="delete" data-case-id="${escapeAttr(c.case_id)}" data-title="${escapeAttr(c.title)}" type="button">删除</button>
      </div>
    </div>`;
}

async function renderCaseList() {
  const el = document.getElementById("case-list");
  if (!el) return;
  try {
    const cases = await listCases();
    if (!cases.length) {
      el.innerHTML = `
        <div class="empty">
          <div class="empty__icon">${icon("folder-open", { size: 22 })}</div>
          <div class="empty__title">还没有剧本</div>
          <div class="empty__hint">把一份消费纠纷剧情粘贴到上面，AI 会解析成结构化案例</div>
        </div>`;
      return;
    }
    el.innerHTML = cases.map(caseItem).join("");
    el.querySelectorAll('[data-action="view"]').forEach((btn) =>
      btn.addEventListener("click", () => openView(btn.dataset.caseId)));
    el.querySelectorAll('[data-action="delete"]').forEach((btn) =>
      btn.addEventListener("click", () => openDeleteConfirm(btn.dataset.caseId, btn.dataset.title)));
  } catch (err) {
    el.innerHTML = `
      <div class="empty">
        <div class="empty__icon">${icon("triangle-alert", { size: 22 })}</div>
        <div class="empty__title">剧本列表加载失败</div>
        <div class="empty__hint">${escapeHtml(err.message || "请检查网络后重试")}</div>
        <button class="empty__action" id="retry-cases" type="button">${icon("rotate-ccw")}<span>重试</span></button>
      </div>`;
    const retry = document.getElementById("retry-cases");
    if (retry) retry.addEventListener("click", () => renderCaseList());
  }
}

// ---------- 弹窗(设置页内复用) ----------

function makeModal({ title, bodyHtml, actions }) {
  const overlay = document.createElement("div");
  overlay.className = "settings-modal";
  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });

  const dialog = document.createElement("div");
  dialog.className = "settings-modal__dialog";

  const head = document.createElement("h3");
  head.className = "settings-modal__title";
  head.textContent = title;

  const body = document.createElement("div");
  body.className = "settings-modal__body";
  body.innerHTML = bodyHtml;

  const act = document.createElement("div");
  act.className = "settings-modal__actions";
  for (const a of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = a.kind === "confirm" ? "settings-modal__confirm" : "settings-modal__cancel";
    btn.textContent = a.label;
    btn.addEventListener("click", () => {
      overlay.remove();
      if (typeof a.onClick === "function") a.onClick();
    });
    act.appendChild(btn);
  }

  dialog.append(head, body, act);
  overlay.appendChild(dialog);
  document.body.appendChild(overlay);
}

async function openView(caseId) {
  let detail;
  try {
    detail = await getCase(caseId);
  } catch (err) {
    makeModal({ title: "加载失败", bodyHtml: "<p>无法读取剧本详情。</p>", actions: [{ label: "关闭", kind: "cancel" }] });
    return;
  }
  const isSeed = detail.source === "seed";
  const npcBlocks = (detail.npcs || []).map((n) => `
    <div class="case-view__npc">
      <div class="case-view__npc-head">${escapeHtml(n.role_label || n.npc_id)} · ${escapeHtml(n.name)}</div>
      <div class="case-view__field"><span>初始诉求</span>${escapeHtml(n.initial_demand || "—")}</div>
      <div class="case-view__field"><span>硬底线</span>${escapeHtml(n.bottom_line || "—")}</div>
    </div>`).join("");
  const meta = `
    <div class="case-view__row"><span>难度</span>${escapeHtml(detail.difficulty_label)}</div>
    <div class="case-view__row"><span>预计时长</span>${detail.estimated_minutes} 分钟</div>
    <div class="case-view__row"><span>标签</span>${(detail.tags || []).length ? escapeHtml(detail.tags.join("、")) : "—"}</div>
    <div class="case-view__row"><span>来源</span>${isSeed ? "内置剧本" : "上传"}</div>
    <div class="case-view__row"><span>上传人</span>${escapeHtml(detail.uploaded_by || (isSeed ? "内置" : "—"))}</div>
    <div class="case-view__row"><span>更新时间</span>${formatDate(detail.updated_at)}</div>`;
  makeModal({
    title: detail.title,
    bodyHtml: `
      <p class="case-view__summary">${escapeHtml(detail.summary)}</p>
      <div class="case-view__meta">${meta}</div>
      <h4 class="case-view__sub">双方角色</h4>
      ${npcBlocks}`,
    actions: [{ label: "关闭", kind: "cancel" }],
  });
}

function openDeleteConfirm(caseId, title) {
  makeModal({
    title: "删除剧本？",
    bodyHtml: `<p>确定删除「<strong>${escapeHtml(title)}</strong>」吗？删除后不可恢复。</p>
      <p class="case-view__hint">内置剧本会在下次服务重启时自动重新导入。</p>`,
    actions: [
      { label: "取消", kind: "cancel" },
      { label: "删除", kind: "confirm", onClick: () => doDelete(caseId) },
    ],
  });
}

async function doDelete(caseId) {
  try {
    await deleteCase(caseId);
    await renderCaseList();
  } catch (err) {
    makeModal({ title: "删除失败", bodyHtml: "<p>无法删除该剧本，请稍后再试。</p>", actions: [{ label: "关闭", kind: "cancel" }] });
  }
}

async function clearCache() {
  const ok = await confirmDialog({
    title: "清除本地缓存？",
    bodyHtml: "会清掉离线资源并注销后台服务，然后刷新页面重新拉取最新版本。",
    confirmLabel: "清除并刷新",
  });
  if (!ok) return;
  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  }
  if ("serviceWorker" in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
  }
  toast("缓存已清空，正在刷新", { kind: "ok", duration: 1200 });
  setTimeout(() => location.reload(), 500);
}

// ---------- 案例库导入 ----------

function setStatus(text, kind) {
  const el = document.getElementById("import-status");
  el.hidden = !text;
  el.textContent = text || "";
  el.className = "import-status" + (kind ? ` import-status--${kind}` : "");
}

function onFileChosen(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";  // 允许再次选同一个文件
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    document.getElementById("import-text").value = String(reader.result || "");
    setStatus(`已读取 ${file.name}`, "ok");
  };
  reader.readAsText(file, "utf-8");
}

async function doParse() {
  const text = document.getElementById("import-text").value.trim();
  if (!text) {
    setStatus("请先粘贴或读取剧本内容", "error");
    return;
  }
  const btn = document.getElementById("import-parse");
  setBusy(btn, true, "解析中");
  setStatus("解析中…（可能需数十秒）", "loading");
  try {
    const result = await parseCase(text);
    if (!result.ok) {
      setStatus(result.detail || `解析失败（${result.status}）`, "error");
      return;
    }
    renderPreview(result.data);
    setStatus("解析成功，请核对并编辑，然后确认入库", "ok");
  } finally {
    setBusy(btn, false);
  }
}

function renderPreview(data) {
  const npcs = data.npcs || [];
  const difficultyOptions = Object.entries(DIFFICULTY_LABELS)
    .map(([v, label]) => `<option value="${v}" ${v === data.difficulty ? "selected" : ""}>${label}</option>`)
    .join("");

  const npcBlocks = npcs.map((npc) => `
    <div class="import-npc" data-npc-id="${npc.npc_id}">
      <div class="import-npc__head">${escapeHtml(npc.role_label || npc.npc_id)}</div>
      <label class="import-field"><span>称呼</span>
        <input type="text" data-field="name" value="${escapeAttr(npc.name)}"></label>
      <label class="import-field"><span>初始诉求</span>
        <input type="text" data-field="initial_demand" value="${escapeAttr(npc.initial_demand || "")}"></label>
      <label class="import-field"><span>硬底线</span>
        <input type="text" data-field="bottom_line" value="${escapeAttr(npc.bottom_line || "")}"></label>
      <label class="import-field"><span>人设（system_prompt）</span>
        <textarea data-field="system_prompt" rows="9">${escapeHtml(npc.system_prompt)}</textarea></label>
    </div>
  `).join("");

  document.getElementById("import-preview").innerHTML = `
    <div class="import-preview">
      <div class="import-preview__head">解析结果预览</div>
      <label class="import-field"><span>标题</span>
        <input type="text" id="pv-title" value="${escapeAttr(data.title || "")}"></label>
      <label class="import-field"><span>摘要</span>
        <textarea id="pv-summary" rows="3">${escapeHtml(data.summary || "")}</textarea></label>
      <div class="import-field-row">
        <label class="import-field"><span>难度</span>
          <select id="pv-difficulty">${difficultyOptions}</select></label>
        <label class="import-field"><span>预计时长（分钟）</span>
          <input type="number" id="pv-minutes" min="5" max="90" value="${data.estimated_minutes || 15}"></label>
      </div>
      <label class="import-field"><span>标签（逗号分隔）</span>
        <input type="text" id="pv-tags" value="${escapeAttr((data.tags || []).join("、"))}"></label>
      ${npcBlocks}
      <div class="import-actions">
        <button class="settings__btn" id="preview-cancel" type="button">取消</button>
        <button class="settings__btn settings__btn--confirm" id="preview-confirm" type="button">确认入库</button>
      </div>
    </div>
  `;
  document.getElementById("import-preview").hidden = false;

  document.getElementById("preview-cancel").addEventListener("click", hidePreview);
  document.getElementById("preview-confirm").addEventListener("click", () => doConfirm(npcs));
}

function hidePreview() {
  const pv = document.getElementById("import-preview");
  pv.hidden = true;
  pv.innerHTML = "";
}

async function doConfirm(originalNpcs) {
  const btn = document.getElementById("preview-confirm");
  setBusy(btn, true, "入库中");
  try {
    const npcs = originalNpcs.map((npc) => {
      const block = document.querySelector(`.import-npc[data-npc-id="${npc.npc_id}"]`);
      const val = (f) => block.querySelector(`[data-field="${f}"]`).value.trim();
      return {
        ...npc,
        name: val("name"),
        initial_demand: val("initial_demand"),
        bottom_line: val("bottom_line"),
        system_prompt: block.querySelector('[data-field="system_prompt"]').value,
      };
    });

    const difficulty = document.getElementById("pv-difficulty").value;
    const payload = {
      title: document.getElementById("pv-title").value.trim(),
      summary: document.getElementById("pv-summary").value.trim(),
      difficulty,
      difficulty_label: DIFFICULTY_LABELS[difficulty],
      estimated_minutes: parseInt(document.getElementById("pv-minutes").value, 10) || 15,
      tags: document.getElementById("pv-tags").value.split(/[,，、]/).map(s => s.trim()).filter(Boolean),
      npcs,
    };

    const result = await createCase(payload);
    if (!result.ok) {
      setStatus(result.detail || `入库失败（${result.status}）`, "error");
      return;
    }
    setStatus(`入库成功，case_id：${result.data.case_id}`, "ok");
    toast("剧本已入库", { kind: "ok" });
    hidePreview();
    document.getElementById("import-text").value = "";
    renderCaseList();
  } finally {
    setBusy(btn, false);
  }
}

async function init() {
  const user = await ensureAuthed();
  if (!user) return;
  $app.innerHTML = renderShell(user);
  await checkHealth();
  document.getElementById("clear-cache").addEventListener("click", clearCache);
  document.getElementById("logout-btn").addEventListener("click", async () => {
    await logout();
    window.location.href = "./login.html";
  });
  // 案例库导入/删除仅管理员可用（后端同样 403，这里隐藏 UI 避免调解员看到不可用入口）
  if (user.role === "admin") {
    renderCaseList();
    document.getElementById("import-parse").addEventListener("click", doParse);
    document.getElementById("import-file").addEventListener("change", onFileChosen);
  }
}

init();