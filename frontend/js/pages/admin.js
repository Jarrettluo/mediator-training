// 管理中心（演示版）：两个标签页 —— 用户管理 + 案例历史。
// 数据与历史卡片渲染集中在 ../demo-data.js，与用户详情页(user-detail)共用同一套。
// 后端接通后：用户列表 → GET /api/users；案例历史 → GET /api/history；
//              用户详情 → 跳 user-detail.html?uid=（详情的改角色/禁用 → PATCH /api/users/{uid}）。
import {
  DEMO_USERS,
  DEMO_HISTORY,
  SELF_UID,
  escapeHtml,
  maskPhone,
  avatarInitial,
  avatarIndex,
  relTime,
  historyFor,
  historyCardHtml,
} from "../demo-data.js";

const $app = document.getElementById("app");

// ============ 外壳 ============

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title"><i class="fa-solid fa-user-shield" aria-hidden="true"></i><span>管理中心</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页"><i class="fa-solid fa-house" aria-hidden="true"></i><span>首页</span></a>
      </div>
    </div>
    <main class="admin">
      <div class="admin-tabs" id="admin-tabs">
        <button class="admin-tab is-active" data-tab="users" type="button">
          <i class="fa-solid fa-users" aria-hidden="true"></i><span>用户管理</span>
          <span class="admin-tab__count" id="tab-users-count"></span>
        </button>
        <button class="admin-tab" data-tab="history" type="button">
          <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>案例历史</span>
          <span class="admin-tab__count" id="tab-history-count"></span>
        </button>
      </div>
      <section class="admin__view" id="view-users"></section>
      <section class="admin__view" id="view-history" hidden></section>
      <a class="demo-return" href="./register.html"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i><span>演示 · 返回注册页</span></a>
    </main>
  `;
}

function chipHtml(value, label, active) {
  return `<button class="filter-chip${active ? " is-active" : ""}" data-filter="${value}" type="button">${label}</button>`;
}

function viewUsersHtml() {
  return `
    <div class="admin-stats">
      <div class="stat-tile"><div class="stat-tile__num" id="stat-total">0</div><div class="stat-tile__label">总用户</div></div>
      <div class="stat-tile stat-tile--admin"><div class="stat-tile__num" id="stat-admin">0</div><div class="stat-tile__label">管理员</div></div>
      <div class="stat-tile stat-tile--mediator"><div class="stat-tile__num" id="stat-mediator">0</div><div class="stat-tile__label">调解员</div></div>
      <div class="stat-tile stat-tile--disabled"><div class="stat-tile__num" id="stat-disabled">0</div><div class="stat-tile__label">已禁用</div></div>
    </div>
    <div class="admin-toolbar">
      <div class="admin-search">
        <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
        <input id="user-search" type="search" placeholder="搜索手机号 / 昵称" autocomplete="off">
      </div>
      <div class="admin-filters" id="user-filters">
        ${chipHtml("all", "全部", true)}
        ${chipHtml("admin", "管理员")}
        ${chipHtml("mediator", "调解员")}
        ${chipHtml("disabled", "已禁用")}
      </div>
    </div>
    <div class="user-list" id="user-list"></div>
  `;
}

function viewHistoryHtml() {
  const options = ['<option value="all">全部用户</option>'];
  for (const u of DEMO_USERS) {
    const label = `${u.nickname || maskPhone(u.phone)}${u.role === "admin" ? "（管理员）" : ""}`;
    options.push(`<option value="${escapeHtml(u.uid)}">${escapeHtml(label)}</option>`);
  }
  return `
    <div class="admin-toolbar history-toolbar">
      <div class="filter-block">
        <span class="filter-block__label">筛选用户</span>
        <select class="history-filter" id="history-filter">${options.join("")}</select>
      </div>
      <div class="filter-block">
        <span class="filter-block__label">排序</span>
        <select class="history-filter" id="history-sort">
          <option value="time_desc">时间降序</option>
          <option value="time_asc">时间升序</option>
          <option value="score_desc">分数降序</option>
        </select>
      </div>
    </div>
    <div class="history-list" id="history-list"></div>
  `;
}

// ============ 用户列表 ============

const state = { tab: "users", userQuery: "", userFilter: "all", historyUser: "all", historySort: "time_desc" };

function userCardHtml(u) {
  const isSelf = u.uid === SELF_UID;
  const name = u.nickname
    ? `<span class="user-card__name">${escapeHtml(u.nickname)}</span>`
    : `<span class="user-card__name--empty">未设置昵称</span>`;
  const badges = [
    `<span class="badge ${u.role === "admin" ? "badge--admin" : "badge--mediator"}">${u.role === "admin" ? "管理员" : "调解员"}</span>`,
    `<span class="badge ${u.status === "disabled" ? "badge--disabled" : "badge--active"}">${u.status === "disabled" ? "已禁用" : "正常"}</span>`,
    isSelf ? '<span class="badge badge--self">当前账号</span>' : "",
  ].join("");
  return `
    <button class="user-card" data-uid="${escapeHtml(u.uid)}" type="button">
      <div class="avatar avatar--${avatarIndex(u.phone)}">${escapeHtml(avatarInitial(u))}</div>
      <div class="user-card__main">
        <div class="user-card__head">${name}${badges}</div>
        <div class="user-card__phone">${escapeHtml(maskPhone(u.phone))}</div>
        <div class="user-card__meta">
          <span><i class="fa-regular fa-clock" aria-hidden="true"></i> 最后登录 ${relTime(u.last_login_at)}</span>
          <span><i class="fa-solid fa-list-check" aria-hidden="true"></i> 案例 ${historyFor(u.uid).length}</span>
        </div>
      </div>
      <i class="fa-solid fa-chevron-right user-card__chevron" aria-hidden="true"></i>
    </button>`;
}

function renderStats() {
  const admin = DEMO_USERS.filter((u) => u.role === "admin").length;
  const mediator = DEMO_USERS.filter((u) => u.role === "mediator").length;
  const disabled = DEMO_USERS.filter((u) => u.status === "disabled").length;
  document.getElementById("stat-total").textContent = DEMO_USERS.length;
  document.getElementById("stat-admin").textContent = admin;
  document.getElementById("stat-mediator").textContent = mediator;
  document.getElementById("stat-disabled").textContent = disabled;
}

function renderUserList() {
  const el = document.getElementById("user-list");
  let list = [...DEMO_USERS];
  if (state.userFilter === "admin") list = list.filter((u) => u.role === "admin");
  else if (state.userFilter === "mediator") list = list.filter((u) => u.role === "mediator");
  else if (state.userFilter === "disabled") list = list.filter((u) => u.status === "disabled");
  if (state.userQuery) {
    const q = state.userQuery.toLowerCase();
    list = list.filter(
      (u) => u.phone.includes(q) || (u.nickname || "").toLowerCase().includes(q)
    );
  }
  if (!list.length) {
    el.innerHTML = '<div class="user-list__empty">未找到匹配的用户</div>';
    return;
  }
  el.innerHTML = list.map(userCardHtml).join("");
  el.querySelectorAll(".user-card").forEach((card) =>
    card.addEventListener("click", () => openUserDetail(card.dataset.uid))
  );
}

// ============ 案例历史列表 ============

// 未评分(score=null)的排在分数排序的最末
function scoreVal(item) {
  return typeof item.score === "number" ? item.score : -1;
}

function renderHistoryList() {
  const el = document.getElementById("history-list");
  let items = [...DEMO_HISTORY];
  if (state.historyUser !== "all") {
    items = items.filter((i) => i.trainer_uid === state.historyUser);
  }
  if (state.historySort === "score_desc") {
    items.sort((a, b) => scoreVal(b) - scoreVal(a));
  } else if (state.historySort === "time_asc") {
    items.sort((a, b) => a.started_at.localeCompare(b.started_at));
  } else {
    items.sort((a, b) => b.started_at.localeCompare(a.started_at));
  }
  if (!items.length) {
    el.innerHTML = '<div class="user-list__empty">暂无案例记录</div>';
    return;
  }
  el.innerHTML = items.map((i) => historyCardHtml(i, { showTrainer: true })).join("");
}

// ============ 跳转用户详情 ============

function openUserDetail(uid) {
  window.location.href = `./user-detail.html?uid=${encodeURIComponent(uid)}`;
}

// ============ 标签切换与事件 ============

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll(".admin-tab").forEach((t) =>
    t.classList.toggle("is-active", t.dataset.tab === tab)
  );
  document.getElementById("view-users").hidden = tab !== "users";
  document.getElementById("view-history").hidden = tab !== "history";
}

function init() {
  $app.innerHTML = renderShell();
  document.getElementById("tab-users-count").textContent = DEMO_USERS.length;
  document.getElementById("tab-history-count").textContent = DEMO_HISTORY.length;
  document.getElementById("view-users").innerHTML = viewUsersHtml();
  document.getElementById("view-history").innerHTML = viewHistoryHtml();
  renderStats();
  renderUserList();
  renderHistoryList();

  document.querySelectorAll(".admin-tab").forEach((t) =>
    t.addEventListener("click", () => switchTab(t.dataset.tab))
  );
  document.querySelectorAll(".filter-chip").forEach((c) =>
    c.addEventListener("click", () => {
      state.userFilter = c.dataset.filter;
      document.querySelectorAll(".filter-chip").forEach((x) =>
        x.classList.toggle("is-active", x === c)
      );
      renderUserList();
    })
  );
  document.getElementById("user-search").addEventListener("input", (e) => {
    state.userQuery = e.target.value.trim();
    renderUserList();
  });
  document.getElementById("history-filter").addEventListener("change", (e) => {
    state.historyUser = e.target.value;
    renderHistoryList();
  });
  document.getElementById("history-sort").addEventListener("change", (e) => {
    state.historySort = e.target.value;
    renderHistoryList();
  });
}

init();