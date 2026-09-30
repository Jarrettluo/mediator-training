// 设置页 - API 状态、缓存清理、版本信息、案例库导入
import { logout, parseCase, createCase } from "../api.js";
import { ensureAuthed } from "../auth-guard.js";

const $app = document.getElementById("app");
const DIFFICULTY_LABELS = { beginner: "初级", intermediate: "中级", advanced: "高级" };

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, "&quot;");
}

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title"><i class="fa-solid fa-gear" aria-hidden="true"></i><span>设置</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页"><i class="fa-solid fa-house" aria-hidden="true"></i><span>首页</span></a>
      </div>
    </div>
    <main class="settings">
      <section class="settings__group">
        <h3>案例库 · 导入剧本</h3>
        <div class="import-box">
          <p class="import-hint">粘贴一份消费纠纷案情剧本，AI 解析成结构化案例，预览确认后入库。</p>
          <textarea id="import-text" class="import-textarea" rows="6" placeholder="粘贴剧本原文…"></textarea>
          <div class="import-actions">
            <label class="settings__btn settings__btn--file" for="import-file">
              <i class="fa-solid fa-folder-open" aria-hidden="true"></i><span>读取文件</span>
            </label>
            <input type="file" id="import-file" accept=".txt,.md,text/plain,text/markdown" hidden>
            <button class="settings__btn" id="import-parse" type="button">解析</button>
          </div>
          <div class="import-status" id="import-status" hidden></div>
        </div>
        <div id="import-preview" hidden></div>
      </section>
      <section class="settings__group">
        <h3>服务状态</h3>
        <div class="settings__item">
          <span class="settings__label">后端 API</span>
          <span class="settings__value" id="health-status">检查中...</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">API Key</span>
          <span class="settings__value" id="api-key-status">检查中...</span>
        </div>
      </section>
      <section class="settings__group">
        <h3>本地缓存</h3>
        <div class="settings__item">
          <span class="settings__label">Service Worker 缓存</span>
          <button class="settings__btn settings__btn--danger" id="clear-cache" type="button">清空缓存</button>
        </div>
      </section>
      <section class="settings__group">
        <h3>关于应用</h3>
        <div class="settings__item">
          <span class="settings__label">版本</span>
          <span class="settings__value">2.0.0 MVP</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">实时语音</span>
          <span class="settings__value">阿里云 Qwen-Audio</span>
        </div>
      </section>
      <section class="settings__group">
        <h3>账号</h3>
        <div class="settings__item">
          <span class="settings__label">当前登录</span>
          <button class="settings__btn settings__btn--danger" id="logout-btn" type="button">退出登录</button>
        </div>
      </section>
    </main>
  `;
}

async function checkHealth() {
  const $status = document.getElementById("health-status");
  try {
    // [server-dev 补丁] 子路径部署兼容
    const base = (window.location.pathname || "/").replace(/[^/]*$/, "").replace(/\/$/, "");
    const response = await fetch(`${base}/api/health`);
    if (!response.ok) throw new Error(String(response.status));
    $status.textContent = "正常";
    $status.classList.add("settings__value--ok");
  } catch (err) {
    $status.textContent = "异常";
    $status.classList.add("settings__value--error");
  }
}

function checkApiKey() {
  const $status = document.getElementById("api-key-status");
  $status.textContent = "已由后端配置";
  $status.classList.add("settings__value--ok");
}

async function clearCache() {
  if (!confirm("清空所有本地缓存？")) return;
  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map(key => caches.delete(key)));
  }
  if ("serviceWorker" in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map(registration => registration.unregister()));
  }
  alert("缓存已清空，请刷新页面。");
  location.reload();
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
  btn.disabled = true;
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
    btn.disabled = false;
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
  btn.disabled = true;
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
    hidePreview();
    document.getElementById("import-text").value = "";
  } finally {
    btn.disabled = false;
  }
}

async function init() {
  const ok = await ensureAuthed();
  if (!ok) return;
  $app.innerHTML = renderShell();
  await checkHealth();
  checkApiKey();
  document.getElementById("clear-cache").addEventListener("click", clearCache);
  document.getElementById("logout-btn").addEventListener("click", async () => {
    await logout();
    window.location.href = "./login.html";
  });
  document.getElementById("import-parse").addEventListener("click", doParse);
  document.getElementById("import-file").addEventListener("change", onFileChosen);
}

init();