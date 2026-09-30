// 用户详情页（演示版）：由 admin 用户列表跳入，?uid= 指定用户。
// 数据与历史卡片来自 ../demo-data.js，与管理页复用同一套样式。
// 改造记录：原「底部弹层」改为独立页面，进入 = user-detail.html?uid，退出 = 顶栏返回 admin.html。
import {
  DEMO_USERS,
  SELF_UID,
  escapeHtml,
  maskPhone,
  avatarInitial,
  avatarIndex,
  historyFor,
  historyCardHtml,
} from "../demo-data.js";

const $app = document.getElementById("app");

const uid = new URLSearchParams(window.location.search).get("uid") || SELF_UID;
const u = DEMO_USERS.find((x) => x.uid === uid) || DEMO_USERS[0];
const isSelf = u.uid === SELF_UID;
const histories = historyFor(u.uid);

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2100);
}

function render() {
  const roleBtn = u.role === "admin"
    ? { cls: "ud-btn--ghost", icon: "fa-arrow-down", label: "降为调解员" }
    : { cls: "ud-btn--primary", icon: "fa-arrow-up", label: "设为管理员" };
  const statusBtn = u.status === "disabled"
    ? { cls: "ud-btn--success", icon: "fa-unlock", label: "启用账号" }
    : { cls: "ud-btn--danger", icon: "fa-ban", label: "禁用账号" };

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
            <div class="profile-head__name">${escapeHtml(u.nickname || "未设置昵称")}</div>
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
          <div class="profile-kv"><span>注册时间</span><b>${escapeHtml(u.created_at.slice(0, 10))}</b></div>
          <div class="profile-kv"><span>最后登录</span><b>${escapeHtml(u.last_login_at)}</b></div>
          <div class="profile-kv"><span>案例数</span><b>${histories.length}</b></div>
        </div>
        <div class="profile-actions">
          ${isSelf
            ? '<div class="profile-note">当前登录账号 · 不可更改自身角色或状态</div>'
            : `<button class="ud-btn ${roleBtn.cls}" id="act-role" type="button"><i class="fa-solid ${roleBtn.icon}" aria-hidden="true"></i>${roleBtn.label}</button>
               <button class="ud-btn ${statusBtn.cls}" id="act-status" type="button"><i class="fa-solid ${statusBtn.icon}" aria-hidden="true"></i>${statusBtn.label}</button>`}
        </div>
      </section>
      <div class="section-title"><span>操作历史案例</span><span class="count">${histories.length} 条</span></div>
      <div class="history-list">${historyHtml}</div>
    </main>
  `;

  if (!isSelf) {
    document.getElementById("act-role").addEventListener("click", () => {
      // 演示：真实版本调用 PATCH /api/users/{uid} {role}
      u.role = u.role === "admin" ? "mediator" : "admin";
      toast("演示 · 角色已切换");
      render();
    });
    document.getElementById("act-status").addEventListener("click", () => {
      // 演示：真实版本调用 PATCH /api/users/{uid} {status}
      u.status = u.status === "disabled" ? "active" : "disabled";
      toast("演示 · 状态已更新");
      render();
    });
  }
}

render();