// 设置页 - API 状态、缓存清理、版本信息
import { logout } from "../api.js";
import { ensureAuthed } from "../auth-guard.js";

const $app = document.getElementById("app");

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
}

init();
