// 设置页 - API 状态、缓存清理、版本信息、案例库导入
import { logout, parseCase, createCase, listCases, health } from "../api.js?v=v0.0.36-20261227";
import { icon } from "../icons.js?v=v0.0.36-20261227";
import { ensureAuthed } from "../auth-guard.js?v=v0.0.36-20261227";
import { APP_VERSION } from "../version.js?v=v0.0.36-20261227";
import { toast, confirmDialog, setBusy, skeletonCards } from "../ui.js?v=v0.0.36-20261227";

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
        <a class="settings__item settings__item--link" href="./about.html">
          <span class="settings__label">关于软件</span>
          <span class="settings__chevron" aria-hidden="true">${icon("chevron-right", { size: 18 })}</span>
        </a>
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
          <span class="settings__value">${escapeHtml(user.nickname || user.phone || "—")}</span>
        </div>
        <button class="settings__item settings__item--link settings__item--danger" id="logout-btn" type="button">
          <span class="settings__label">退出登录</span>
          <span class="settings__chevron" aria-hidden="true">${icon("chevron-right", { size: 18 })}</span>
        </button>
        ${user.role === "admin" ? `
        <a class="settings__item settings__item--link" href="./admin.html">
          <span class="settings__label">管理中心</span>
          <span class="settings__chevron" aria-hidden="true">${icon("chevron-right", { size: 18 })}</span>
        </a>` : ""}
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
  // 整张卡都是热区（原来只有右下角「查看」那个小按钮能点）→ 跳独立详情页
  return `
    <a class="case-list__item" href="./case-detail.html?case_id=${escapeAttr(encodeURIComponent(c.case_id))}">
      <div class="case-list__main">
        <div class="case-list__title">${escapeHtml(c.title)}${badge}</div>
        <div class="case-list__summary">${escapeHtml(c.summary)}</div>
        <div class="case-list__meta">
          <span>${isSeed ? "内置剧本" : "上传人：" + escapeHtml(c.uploaded_by || "—")}</span>
          <span>更新 ${formatDate(c.updated_at || c.created_at)}</span>
          ${tagsHtml}
        </div>
      </div>
      <span class="case-list__chevron" aria-hidden="true">${icon("chevron-right", { size: 18 })}</span>
    </a>`;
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
      <label class="import-field"><span>性别（决定音色与头像）</span>
        <select data-field="gender">
          <option value="female" ${npc.gender === "female" ? "selected" : ""}>女</option>
          <option value="male" ${npc.gender === "male" ? "selected" : ""}>男</option>
        </select></label>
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
        gender: val("gender"),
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
  // 从剧本详情页删完跳回来：提示一句，然后清掉标记
  try {
    const deleted = sessionStorage.getItem("cd-deleted");
    if (deleted !== null) {
      sessionStorage.removeItem("cd-deleted");
      toast(deleted ? `已删除「${deleted}」` : "剧本已删除", { kind: "ok" });
    }
  } catch (_) { /* 隐私模式 */ }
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