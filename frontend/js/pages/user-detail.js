// 用户详情页：由 admin 用户列表跳入，?uid= 指定用户。
// 数据来自 GET /api/users/{uid}；改角色/禁用走 PATCH /api/users/{uid}。
// 案例历史卡片与渲染工具复用 ../users.js，与管理页/admin 保持一致。
import { getUser, patchUser, resetPassword } from "../api.js?v=v0.0.4-20261023";
import { requireAdmin } from "../auth-guard.js?v=v0.0.4-20261023";
import { escapeHtml, maskPhone, avatarInitial, avatarIndex, historyCardHtml } from "../users.js?v=v0.0.4-20261023";

const $app = document.getElementById("app");

const uid = new URLSearchParams(window.location.search).get("uid");

let me = null;
let u = null;

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2100);
}

function displayName(user) {
  return user.nickname || maskPhone(user.phone);
}

function render() {
  const isSelf = u.uid === me.uid;
  const roleBtn = u.role === "admin"
    ? { cls: "ud-btn--ghost", icon: "fa-arrow-down", label: "降为调解员" }
    : { cls: "ud-btn--primary", icon: "fa-arrow-up", label: "设为管理员" };
  const statusBtn = u.status === "disabled"
    ? { cls: "ud-btn--success", icon: "fa-unlock", label: "启用账号" }
    : { cls: "ud-btn--danger", icon: "fa-ban", label: "禁用账号" };

  const histories = u.history || [];
  const historyHtml = histories.length
    ? histories.map((i) => historyCardHtml(i)).join("")
    : '<div class="user-list__empty">暂无案例记录</div>';

  $app.innerHTML = `
    <div class="top-bar">
      <div class="top-bar__title">
        <a class="ud-back" href="./admin.html" aria-label="返回用户管理"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></a>
        <i class="fa-solid fa-user" aria-hidden="true"></i><span>用户详情</span>
      </div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./admin.html" aria-label="返回用户管理"><i class="fa-solid fa-users" aria-hidden="true"></i><span>用户管理</span></a>
      </div>
    </div>
    <main class="user-detail">
      <section class="profile-card">
        <div class="profile-head">
          <div class="avatar avatar--${avatarIndex(u.phone)}">${escapeHtml(avatarInitial(u))}</div>
          <div class="profile-head__info">
            <div class="profile-head__name">${escapeHtml(displayName(u))}</div>
            <div class="profile-head__sub">${escapeHtml(maskPhone(u.phone))}</div>
            <div class="profile-head__badges">
              <span class="badge ${u.role === "admin" ? "badge--admin" : "badge--mediator"}">${u.role === "admin" ? "管理员" : "调解员"}</span>
              <span class="badge ${u.status === "disabled" ? "badge--disabled" : "badge--active"}">${u.status === "disabled" ? "已禁用" : "正常"}</span>
              ${isSelf ? '<span class="badge badge--self">当前账号</span>' : ""}
            </div>
          </div>
        </div>
        <div class="profile-grid">
          <div class="profile-kv"><span>UID</span><b>${escapeHtml(u.uid)}</b></div>
          <div class="profile-kv"><span>手机号</span><b>${escapeHtml(u.phone)}</b></div>
          <div class="profile-kv"><span>状态</span><b>${u.status === "disabled" ? "已禁用" : "正常"}</b></div>
          <div class="profile-kv"><span>注册时间</span><b>${escapeHtml((u.created_at || "").slice(0, 10))}</b></div>
          <div class="profile-kv"><span>最后登录</span><b>${escapeHtml(u.last_login_at || "—")}</b></div>
          <div class="profile-kv"><span>案例数</span><b>${u.case_count ?? histories.length}</b></div>
        </div>
        <div class="profile-actions">
          ${isSelf
            ? '<div class="profile-note">当前登录账号 · 不可更改自身角色或状态</div>'
            : `<button class="ud-btn ${roleBtn.cls}" id="act-role" type="button"><i class="fa-solid ${roleBtn.icon}" aria-hidden="true"></i>${roleBtn.label}</button>
               <button class="ud-btn ${statusBtn.cls}" id="act-status" type="button"><i class="fa-solid ${statusBtn.icon}" aria-hidden="true"></i>${statusBtn.label}</button>
               <button class="ud-btn ud-btn--reset" id="act-reset-pw" type="button"><i class="fa-solid fa-key" aria-hidden="true"></i>重置密码</button>`}
        </div>
      </section>
      <div class="section-title"><span>操作历史案例</span><span class="count">${histories.length} 条</span></div>
      <div class="history-list">${historyHtml}</div>
    </main>
  `;

  if (!isSelf) {
    document.getElementById("act-role").addEventListener("click", () => doPatch({
      role: u.role === "admin" ? "mediator" : "admin",
    }));
    document.getElementById("act-status").addEventListener("click", () => doPatch({
      status: u.status === "disabled" ? "active" : "disabled",
    }));
    document.getElementById("act-reset-pw").addEventListener("click", openResetPw);
  }
}

function openResetPw() {
  const overlay = document.createElement("div");
  overlay.className = "pw-modal";
  overlay.innerHTML = `
    <div class="pw-modal__dialog">
      <div class="pw-modal__title">重置「${escapeHtml(displayName(u))}」的密码</div>
      <input class="pw-modal__input" type="text" inputmode="text" placeholder="输入新密码（至少 6 位）" autocomplete="off" spellcheck="false">
      <div class="pw-modal__actions">
        <button class="ud-btn ud-btn--ghost" type="button">取消</button>
        <button class="ud-btn ud-btn--primary" type="button">确认重置</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const input = overlay.querySelector(".pw-modal__input");
  const [cancelBtn, okBtn] = overlay.querySelectorAll(".ud-btn");
  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
  cancelBtn.addEventListener("click", () => overlay.remove());

  const submit = async () => {
    const pw = input.value.trim();
    if (pw.length < 6) { toast("密码至少 6 位"); return; }
    okBtn.disabled = true;
    const res = await resetPassword(u.uid, pw);
    okBtn.disabled = false;
    if (!res.ok) { toast(res.detail || "重置失败，请重试"); return; }
    overlay.remove();
    toast("密码已重置");
  };
  okBtn.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  input.focus();
}

async function doPatch(patch) {
  const res = await patchUser(u.uid, patch);
  if (!res.ok) {
    toast(res.detail || "操作失败，请重试");
    return;
  }
  toast("已更新");
  await load();
}

async function load() {
  try {
    u = await getUser(uid);
  } catch (err) {
    $app.innerHTML = `
      <div class="top-bar">
        <div class="top-bar__title"><i class="fa-solid fa-user" aria-hidden="true"></i><span>用户详情</span></div>
        <div class="top-bar__actions">
          <a class="top-bar__btn" href="./admin.html" aria-label="返回用户管理"><i class="fa-solid fa-users" aria-hidden="true"></i><span>用户管理</span></a>
        </div>
      </div>
      <main class="user-detail"><div class="user-list__empty">用户不存在或已删除</div></main>
    `;
    return;
  }
  render();
}

async function init() {
  me = await requireAdmin();
  if (!me) return;
  if (!uid) {
    window.location.href = "./admin.html";
    return;
  }
  await load();
}

init();