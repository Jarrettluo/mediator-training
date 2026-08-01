// 后端 REST API 封装
const API_BASE = window.location.origin;

export async function listCases() {
  const r = await fetch(`${API_BASE}/api/cases`);
  if (!r.ok) throw new Error(`Failed to list cases: ${r.status}`);
  return r.json();
}

export async function getCase(caseId) {
  const r = await fetch(`${API_BASE}/api/cases/${caseId}`);
  if (!r.ok) throw new Error(`Failed to get case: ${r.status}`);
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

export async function listHistory(limit = 50) {
  const r = await fetch(`${API_BASE}/api/history?limit=${limit}`);
  if (!r.ok) throw new Error(`Failed to list history: ${r.status}`);
  return r.json();
}

export async function getHistory(sessionId) {
  const r = await fetch(`${API_BASE}/api/history/${sessionId}`);
  if (!r.ok) throw new Error(`Failed to get history: ${r.status}`);
  return r.json();
}
