// 简易 PWA Service Worker - 缓存首屏资源
const CACHE_VERSION = "mediator-training-v2-065";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./login.html",
  "./register.html",
  "./session.html",
  "./history.html",
  "./history-detail.html",
  "./settings.html",
  "./case-detail.html",
  "./about.html",
  "./admin.html",
  "./user-detail.html",
  "./manifest.json",
  "./assets/icons/icon-180.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./css/theme.css",
  "./css/components.css",
  "./css/login.css",
  "./css/icons.css",
  "./css/ui.css",
  "./css/about.css",
  "./js/font-lock.js",
  "./js/screen-lock.js",
  "./js/components/call-view.js",
  "./js/app-height.js",
  "./js/icons.js",
  "./js/ui.js",
  "./js/pages/about.js",
  "./assets/fonts/inter-latin.woff2",
  "./assets/fonts/inter-latin-ext.woff2",
  "./assets/kubai/element.js",
  "./assets/kubai/line/icons/speech.js",
  "./audio-worklet-processor.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // WebSocket 和 API 请求不走缓存
  // [server-dev 补丁] startsWith("/api/") → includes("/api/"):兼容 /trainning-dev/ 子路径部署
  if (url.protocol === "ws:" || url.protocol === "wss:" || url.pathname.includes("/api/")) {
    return;
  }

  // 网络优先, 失败时回退到缓存
  // `cache: "no-store"` 强制绕过 HTTP 缓存 —— 否则 SW 内的 fetch 可能拿到
  // 启发式新鲜度的旧副本,连网都不发,表现为「改完 JS 刷新还是旧的」。
  event.respondWith(
    fetch(event.request, { cache: "no-store" })
      .then((response) => {
        // 成功:克隆到缓存
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});