// 管理中心：两个标签页 —— 用户管理 + 案例历史。
// 用户列表/详情动作走 /api/users*；案例历史走 /api/history（支持按用户过滤 + 排序）。
// 渲染工具集中 ../users.js，与用户详情页共用同一套卡片样式。
import { listUsers, listHistory } from "../api.js?v=v0.0.10-20261226";
import { icon } from "../icons.js?v=v0.0.10-20261226";
import { requireAdmin } from "../auth-guard.js?v=v0.0.10-20261226";
import {
  escapeHtml,
  maskPhone,
  avatarInitial,
  avatarIndex,
  relTime,
  historyCardHtml,
} from "../users.js?v=v0.0.10-20261226";
import { skeletonCards } from "../ui.js?v=v0.0.10-20261226";

const $app = document.getElementById("app");

// ============ 外壳 ============

function renderShell() {
  return `
    <div class="top-bar">
      <div class="top-bar__title">${icon("shield-user", { size: 20 })}<span>管理中心</span></div>
      <div class="top-bar__actions">
        <a class="top-bar__btn" href="./index.html" aria-label="返回首页">${icon("home")}<span>首页</span></a>
      </div>
    </div>
    <main class="admin">
      <div class="admin-tabs" id="admin-tabs">
        <button class="admin-tab is-active" data-tab="users" type="button">
          ${icon("users")}<span>用户管理</span>
          <span class="admin-tab__count" id="tab-users-count"></span>
        </button>
        <button class="admin-tab" data-tab="history" type="button">
          ${icon("history")}<span>案例历史</span>
          <span class="admin-tab__count" id="tab-history-count"></span>
        </button>
      </div>
      <section class="admin__view" id="view-users"></section>
      <section class="admin__view" id="view-history" hidden></section>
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
        ${icon("search")}
        <input id="user-search" type="search" placeholder="搜索手机号 / 昵称" autocomplete="off">
      </div>
      <div class="admin-filters" id="user-filters">
        ${chipHtml("all", "全部", true)}
        ${chipHtml("admin", "管理员")}
        ${chipHtml("mediator", "调解员")}
        ${chipHtml("disabled", "已禁用")}
      </div>
    </div>
    <div class="user-list" id="user-list">${skeletonCards(3)}</div>
  `;
}

function viewHistoryHtml() {
  return `
    <div class="admin-toolbar history-toolbar">
      <div class="filter-block">
        <span class="filter-block__label">筛选用户</span>
        <select class="history-filter" id="history-filter">
          <option value="all">全部用户</option>
        </select>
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
    <div class="history-list" id="history-list">${skeletonCards(2)}</div>
  `;
}

// ============ 状态 ============

const state = {
  tab: "users",
  userQuery: "",
  userFilter: "all",
  historyUser: "all",
  historySort: "time_desc",
  users: [],
  history: [],
  selfUid: null,
};

// 用户标签订阅：uid → 显示名（昵称优先，否则脱敏手机号）
function userLabelOf(u) {
  return u.nickname || maskPhone(u.phone);
}

function userCardHtml(u) {
  const isSelf = u.uid === state.selfUid;
  const name = `<span class="user-card__name">${escapeHtml(userLabelOf(u))}</span>`;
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
          <span>${icon("clock")} 最后登录 ${relTime(u.last_login_at)}</span>
          <span>${icon("list-checks")} 案例 ${u.case_count ?? 0}</span>
        </div>
      </div>
      ${icon("chevron-right", { cls: "user-card__chevron" })}
    </button>`;
}

function renderStats() {
  const users = state.users;
  const admin = users.filter((u) => u.role === "admin").length;
  const mediator = users.filter((u) => u.role === "mediator").length;
  const disabled = users.filter((u) => u.status === "disabled").length;
  document.getElementById("stat-total").textContent = users.length;
  document.getElementById("stat-admin").textContent = admin;
  document.getElementById("stat-mediator").textContent = mediator;
  document.getElementById("stat-disabled").textContent = disabled;
}

function renderUserList() {
  const el = document.getElementById("user-list");
  let list = [...state.users];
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
    const hasQuery = !!(state.userQuery || state.userFilter !== "all");
    el.innerHTML = `
      <div class="empty">
        <div class="empty__icon">${icon("search", { size: 22 })}</div>
        <div class="empty__title">${hasQuery ? "没有匹配的用户" : "还没有用户"}</div>
        <div class="empty__hint">${hasQuery ? "换个手机号或昵称再试，或清掉筛选条件" : "新注册的账号会出现在这里"}</div>
        ${hasQuery ? '<button class="empty__action" id="clear-user-filter" type="button">清空筛选</button>' : ""}
      </div>`;
    const clear = document.getElementById("clear-user-filter");
    if (clear) clear.addEventListener("click", () => {
      state.userQuery = "";
      state.userFilter = "all";
      const input = document.getElementById("user-search");
      if (input) input.value = "";
      document.querySelectorAll(".filter-chip").forEach((x) =>
        x.classList.toggle("is-active", x.dataset.filter === "all")
      );
      renderUserList();
    });
    return;
  }
  el.innerHTML = list.map(userCardHtml).join("");
  el.querySelectorAll(".user-card").forEach((card) =>
    card.addEventListener("click", () => openUserDetail(card.dataset.uid))
  );
}

// ============ 案例历史列表 ============

function renderHistoryFilterOptions() {
  const $select = document.getElementById("history-filter");
  const options = ['<option value="all">全部用户</option>'];
  for (const u of state.users) {
    const label = `${userLabelOf(u)}${u.role === "admin" ? "（管理员）" : ""}`;
    options.push(`<option value="${escapeHtml(u.uid)}">${escapeHtml(label)}</option>`);
  }
  $select.innerHTML = options.join("");
  $select.value = state.historyUser;
}

function renderHistoryList() {
  const el = document.getElementById("history-list");
  const items = state.history;
  if (!items.length) {
    el.innerHTML = `
      <div class="empty">
        <div class="empty__icon">${icon("history", { size: 22 })}</div>
        <div class="empty__title">暂无案例记录</div>
        <div class="empty__hint">${state.historyUser === "all" ? "还没有人完成过训练" : "该用户还没有完成过训练"}</div>
      </div>`;
    return;
  }
  const labelByUid = new Map(state.users.map((u) => [u.uid, userLabelOf(u)]));
  el.innerHTML = items
    .map((i) => historyCardHtml(i, { showTrainer: true, trainerLabel: labelByUid.get(i.trainer) || i.trainer }))
    .join("");
}

async function loadHistory() {
  const el = document.getElementById("history-list");
  try {
    const uid = state.historyUser === "all" ? "" : state.historyUser;
    state.history = await listHistory(200, state.historySort, uid);
    document.getElementById("tab-history-count").textContent = state.history.length;
    renderHistoryList();
  } catch (err) {
    el.innerHTML = `
      <div class="empty">
        <div class="empty__icon">${icon("triangle-alert", { size: 22 })}</div>
        <div class="empty__title">案例历史加载失败</div>
        <div class="empty__hint">${escapeHtml(err.message || "请检查网络后重试")}</div>
        <button class="empty__action" id="retry-history" type="button">${icon("rotate-ccw")}<span>重试</span></button>
      </div>`;
    const retry = document.getElementById("retry-history");
    if (retry) retry.addEventListener("click", () => loadHistory());
  }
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

async function init() {
  const me = await requireAdmin();
  if (!me) return;
  state.selfUid = me.uid;
  $app.innerHTML = renderShell();
  document.getElementById("view-users").innerHTML = viewUsersHtml();
  document.getElementById("view-history").innerHTML = viewHistoryHtml();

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
    loadHistory();
  });
  document.getElementById("history-sort").addEventListener("change", (e) => {
    state.historySort = e.target.value;
    loadHistory();
  });

  try {
    state.users = await listUsers();
    document.getElementById("tab-users-count").textContent = state.users.length;
    renderStats();
    renderUserList();
    renderHistoryFilterOptions();
  } catch (err) {
    document.getElementById("user-list").innerHTML = `
      <div class="empty">
        <div class="empty__icon">${icon("triangle-alert", { size: 22 })}</div>
        <div class="empty__title">用户列表加载失败</div>
        <div class="empty__hint">${escapeHtml(err.message || "请检查网络后重试")}</div>
        <button class="empty__action" id="retry-users" type="button">${icon("rotate-ccw")}<span>重试</span></button>
      </div>`;
    const retry = document.getElementById("retry-users");
    if (retry) retry.addEventListener("click", () => init());
  }
  await loadHistory();
}

init();