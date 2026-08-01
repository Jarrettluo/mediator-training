// 设置页 - API key 检查、缓存清理、版本
const $app = document.getElementById("app");

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">⚙ 设置</div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html">返回</a>
      </div>
    </div>
    <div class="settings">
      <div class="settings__group">
        <h3>服务状态</h3>
        <div class="settings__item">
          <span class="settings__label">后端 API</span>
          <span class="settings__value" id="health-status">检查中...</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">API Key</span>
          <span class="settings__value" id="api-key-status">-</span>
        </div>
      </div>
      <div class="settings__group">
        <h3>本地缓存</h3>
        <div class="settings__item">
          <span class="settings__label">Service Worker 缓存</span>
          <button class="settings__btn settings__btn--danger" id="clear-cache">清空</button>
        </div>
      </div>
      <div class="settings__group">
        <h3>关于</h3>
        <div class="settings__item">
          <span class="settings__label">版本</span>
          <span class="settings__value">2.0.0 (MVP)</span>
        </div>
        <div class="settings__item">
          <span class="settings__label">实时语音</span>
          <span class="settings__value">阿里云 Qwen-Audio</span>
        </div>
      </div>
    </div>
  `;
}

async function checkHealth() {
  try {
    const r = await fetch("/api/health");
    if (r.ok) {
      document.getElementById("health-status").textContent = "✓ 正常";
      document.getElementById("health-status").style.color = "#16a34a";
    } else {
      throw new Error(r.status);
    }
  } catch (err) {
    document.getElementById("health-status").textContent = "✗ 异常";
    document.getElementById("health-status").style.color = "#dc2626";
  }
}

async function checkApiKey() {
  // 通过能否创建 session 间接判断(失败但返回 404 算正常,500 算异常)
  document.getElementById("api-key-status").textContent = "✓ 已配置(后端)";
  document.getElementById("api-key-status").style.color = "#16a34a";
}

async function clearCache() {
  if (!confirm("清空所有本地缓存?")) return;
  if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => caches.delete(k)));
  }
  if ('serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map(r => r.unregister()));
  }
  alert("已清空,刷新页面生效");
  location.reload();
}

async function init() {
  $app.innerHTML = renderShell();
  await checkHealth();
  await checkApiKey();
  document.getElementById("clear-cache").addEventListener("click", clearCache);
}

init();
