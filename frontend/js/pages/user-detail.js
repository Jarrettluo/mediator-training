// 用户详情页：由 admin 用户列表跳入，?uid= 指定用户。
// 数据来自 GET /api/users/{uid}；改角色/禁用走 PATCH /api/users/{uid}。
// 案例历史卡片与渲染工具复用 ../users.js，与管理页/admin 保持一致。
import { getUser, patchUser, resetPassword } from "../api.js?v=v0.0.10-20261226";
import { icon } from "../icons.js?v=v0.0.10-20261226";
import { requireAdmin } from "../auth-guard.js?v=v0.0.10-20261226";
import { escapeHtml, maskPhone, avatarInitial, avatarIndex, historyCardHtml } from "../users.js?v=v0.0.10-20261226";
import { toast, confirmDialog, setBusy, skeletonCards } from "../ui.js?v=v0.0.10-20261226";

const $app = document.getElementById("app");

const uid = new URLSearchParams(window.location.search).get("uid");

let me = null;
let u = null;

function displayName(user) {
  return user.nickname || maskPhone(user.phone);
}

function render() {
  const isSelf = u.uid === me.uid;
  const roleBtn = u.role === "admin"
    ? { cls: "ud-btn--ghost", icon: "arrow-down", label: "降为调解员" }
    : { cls: "ud-btn--primary", icon: "arrow-up", label: "设为管理员" };
  const statusBtn = u.status === "disabled"
    ? { cls: "ud-btn--success", icon: "lock-open", label: "启用账号" }
    : { cls: "ud-btn--danger", icon: "ban", label: "禁用账号" };

  const histories = u.history || [];
  const historyHtml = histories.length
    ? histories.map((i) => historyCardHtml(i)).join("")
    : `<div class="empty">
         <div class="empty__icon">${icon("history", { size: 22 })}</div>
         <div class="empty__title">还没有案例记录</div>
         <div class="empty__hint">${escapeHtml(displayName(u))} 还没有完成过训练</div>
       </div>`;

  $app.innerHTML = `
    <div class="top-bar">
      <div class="top-bar__title">
        <a class="ud-back" href="./admin.html" aria-label="返回用户管理">${icon("arrow-left")}</a>
        ${icon("user", { size: 20 })}<span>用户详情</span>
      </div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./admin.html" aria-label="返回用户管理">${icon("users")}<span>用户管理</span></a>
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
            : `<button class="ud-btn ${roleBtn.cls}" id="act-role" type="button">${icon(roleBtn.icon)}${roleBtn.label}</button>
               <button class="ud-btn ${statusBtn.cls}" id="act-status" type="button">${icon(statusBtn.icon)}${statusBtn.label}</button>
               <button class="ud-btn ud-btn--reset" id="act-reset-pw" type="button">${icon("key")}重置密码</button>`}
        </div>
      </section>
      <div class="section-title"><span>操作历史案例</span><span class="count">${histories.length} 条</span></div>
      <div class="history-list">${historyHtml}</div>
    </main>
  `;

  if (!isSelf) {
    document.getElementById("act-role").addEventListener("click", async () => {
      const toAdmin = u.role !== "admin";
      const ok = await confirmDialog({
        title: toAdmin ? "设为管理员？" : "降为调解员？",
        bodyHtml: `<b>${escapeHtml(displayName(u))}</b> 将${toAdmin ? "获得管理中心与案例库的权限" : "失去管理中心与案例库的权限"}。`,
        confirmLabel: toAdmin ? "设为管理员" : "降为调解员",
        danger: !toAdmin,
      });
      if (ok) doPatch({ role: toAdmin ? "admin" : "mediator" });
    });
    document.getElementById("act-status").addEventListener("click", async () => {
      const enabling = u.status === "disabled";
      const ok = await confirmDialog({
        title: enabling ? "启用账号？" : "禁用账号？",
        bodyHtml: enabling
          ? `<b>${escapeHtml(displayName(u))}</b> 将恢复登录与训练。`
          : `<b>${escapeHtml(displayName(u))}</b> 将立即无法登录，已有记录保留。`,
        confirmLabel: enabling ? "启用" : "禁用",
        danger: !enabling,
      });
      if (ok) doPatch({ status: enabling ? "active" : "disabled" });
    });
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
    if (pw.length < 6) { toast("密码至少 6 位", { kind: "error" }); return; }
    setBusy(okBtn, true, "重置中");
    const res = await resetPassword(u.uid, pw);
    setBusy(okBtn, false);
    if (!res.ok) { toast(res.detail || "重置失败，请重试", { kind: "error" }); return; }
    overlay.remove();
    toast("密码已重置", { kind: "ok" });
  };
  okBtn.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  input.focus();
}

async function doPatch(patch) {
  const buttons = [...document.querySelectorAll(".profile-actions .ud-btn")];
  buttons.forEach((b) => { b.disabled = true; b.classList.add("is-busy"); });
  try {
    const res = await patchUser(u.uid, patch);
    if (!res.ok) {
      toast(res.detail || "操作失败，请重试", { kind: "error" });
      buttons.forEach((b) => { b.disabled = false; b.classList.remove("is-busy"); });
      return;
    }
    toast("已更新", { kind: "ok" });
    await load();
  } catch (err) {
    toast(err.message || "网络错误，请重试", { kind: "error" });
    buttons.forEach((b) => { b.disabled = false; b.classList.remove("is-busy"); });
  }
}

function renderTopBar() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">
        <a class="ud-back" href="./admin.html" aria-label="返回用户管理">${icon("arrow-left")}</a>
        ${icon("user", { size: 20 })}<span>用户详情</span>
      </div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./admin.html" aria-label="返回用户管理">${icon("users")}<span>用户管理</span></a>
      </div>
    </div>`;
}

async function load() {
  $app.innerHTML = `${renderTopBar()}<main class="user-detail">${skeletonCards(2)}</main>`;
  try {
    u = await getUser(uid);
  } catch (err) {
    $app.innerHTML = `
      <div class="top-bar">
        <div class="top-bar__title">${icon("user", { size: 20 })}<span>用户详情</span></div>
        <div class="top-bar__actions">
          <a class="top-bar__btn" href="./admin.html" aria-label="返回用户管理">${icon("users")}<span>用户管理</span></a>
        </div>
      </div>
      <main class="user-detail">
        <div class="empty">
          <div class="empty__icon">${icon("user", { size: 22 })}</div>
          <div class="empty__title">用户不存在或已删除</div>
          <div class="empty__hint">该账号可能已被清理，返回用户管理查看其他人</div>
          <a class="empty__action" href="./admin.html">${icon("users")}<span>回到用户管理</span></a>
        </div>
      </main>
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