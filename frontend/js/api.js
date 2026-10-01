// 后端 REST API 封装
// [server-dev 补丁] 支持子路径部署(如 /trainning-dev/):从页面路径推导挂载前缀,
// 根路径部署时推导结果为空串,行为与原版完全一致。
const APP_BASE = (window.location.pathname || "/").replace(/[^/]*$/, "").replace(/\/$/, "");
const API_BASE = window.location.origin + APP_BASE;

export async function listCases() {
  const r = await fetch(`${API_BASE}/api/cases`);
  if (!r.ok) throw new Error(`Failed to list cases: ${r.status}`);
  return r.json();
}

export async function health() {
  const r = await fetch(`${API_BASE}/api/health`);
  if (!r.ok) throw new Error(`Health check failed: ${r.status}`);
  return r.json();
}

export async function getCase(caseId) {
  const r = await fetch(`${API_BASE}/api/cases/${encodeURIComponent(caseId)}`);
  if (!r.ok) throw new Error(`Failed to get case: ${r.status}`);
  return r.json();
}

export async function deleteCase(caseId) {
  const r = await fetch(`${API_BASE}/api/cases/${encodeURIComponent(caseId)}`, {
    method: "DELETE",
  });
  if (!r.ok) throw new Error(`Failed to delete case: ${r.status}`);
  return r.json();
}

export async function createSession(caseId) {
  const r = await fetch(`${API_BASE}/api/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ case_id: caseId }),
  });
  if (!r.ok) throw new Error(`Failed to create session: ${r.status}`);
  return r.json();
}

// 剧本解析 + 入库(返回 {ok, status, detail, data},不抛错,便于上层提示)
export async function parseCase(text) {
  const r = await fetch(`${API_BASE}/api/cases/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, detail: data.detail || "", data };
}

export async function createCase(payload) {
  const r = await fetch(`${API_BASE}/api/cases`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, detail: data.detail || "", data };
}

export async function listHistory(limit = 50, sort = "time_desc", uid = "") {
  const params = new URLSearchParams({ limit: String(limit), sort });
  if (uid) params.set("uid", uid);
  const r = await fetch(`${API_BASE}/api/history?${params.toString()}`);
  if (!r.ok) throw new Error(`Failed to list history: ${r.status}`);
  return r.json();
}

export async function getHistory(sessionId) {
  const r = await fetch(`${API_BASE}/api/history/${sessionId}`);
  if (!r.ok) throw new Error(`Failed to get history: ${r.status}`);
  return r.json();
}

export async function clearHistory() {
  const r = await fetch(`${API_BASE}/api/history`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
  });
  if (!r.ok) throw new Error(`Failed to clear history: ${r.status}`);
  return r.json();
}

export async function login(phone, password) {
  const r = await fetch(`${API_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password }),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, detail: data.detail || "", data };
}

export async function register(phone, password, nickname) {
  const r = await fetch(`${API_BASE}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password, nickname: nickname || null }),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, detail: data.detail || "", data };
}

export async function logout() {
  await fetch(`${API_BASE}/api/auth/logout`, { method: "POST" }).catch(() => {});
}

// 当前登录用户信息；未登录返回 {authenticated: false}
export async function getMe() {
  const r = await fetch(`${API_BASE}/api/auth/me`);
  if (!r.ok) return { authenticated: false };
  return r.json();
}

// ============ 管理员用户管理 ============

export async function listUsers(opts = {}) {
  const params = new URLSearchParams();
  if (opts.search) params.set("search", opts.search);
  if (opts.role) params.set("role", opts.role);
  if (opts.status) params.set("status", opts.status);
  const qs = params.toString();
  const r = await fetch(`${API_BASE}/api/users${qs ? `?${qs}` : ""}`);
  if (!r.ok) throw new Error(`Failed to list users: ${r.status}`);
  return r.json();
}

export async function getUser(uid) {
  const r = await fetch(`${API_BASE}/api/users/${encodeURIComponent(uid)}`);
  if (!r.ok) throw new Error(`Failed to get user: ${r.status}`);
  return r.json();
}

export async function patchUser(uid, patch) {
  const r = await fetch(`${API_BASE}/api/users/${encodeURIComponent(uid)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, detail: data.detail || "", data };
}

export async function resetPassword(uid, password) {
  const r = await fetch(`${API_BASE}/api/users/${encodeURIComponent(uid)}/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, detail: data.detail || "", data };
}
