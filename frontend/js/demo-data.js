// 管理中心与用户详情页共用的演示数据 + 渲染工具（待接后端）。
// 数据集中在 DEMO_USERS / DEMO_HISTORY；后端接通后由 /api/users、/api/history 替换。
// 历史卡片渲染（historyCardHtml）在此集中，保证管理页与用户详情页样式一致。
import { reviewBadge } from "./score.js";

export const SELF_UID = "u_9f2a"; // 演示：当前登录的管理员

// ============ 演示数据（待接后端） ============

export const DEMO_USERS = [
  { uid: "u_9f2a", phone: "13800000001", nickname: "王调解", role: "admin", status: "active", created_at: "2026-06-01 10:00", last_login_at: "2026-09-30 15:40" },
  { uid: "u_31b8", phone: "13912345678", nickname: "", role: "mediator", status: "active", created_at: "2026-08-12 09:20", last_login_at: "2026-09-29 20:05" },
  { uid: "u_6c4d", phone: "13788442211", nickname: "小李", role: "mediator", status: "active", created_at: "2026-08-20 14:30", last_login_at: "2026-09-28 11:18" },
  { uid: "u_2e7f", phone: "13656565656", nickname: "张诚", role: "mediator", status: "active", created_at: "2026-09-02 08:00", last_login_at: "2026-09-27 19:42" },
  { uid: "u_8a11", phone: "13534343434", nickname: "陈静", role: "mediator", status: "disabled", created_at: "2026-09-10 16:45", last_login_at: "2026-09-15 10:30" },
  { uid: "u_4b9c", phone: "13478906789", nickname: "赵明", role: "mediator", status: "active", created_at: "2026-09-18 13:10", last_login_at: "2026-09-26 09:03" },
];

export const DEMO_HISTORY = [
  { session_id: "s_1001", trainer_uid: "u_9f2a", case_title: "健身房退卡纠纷", case_summary: "消费者预付年卡后健身房停业，协商退款遇阻。", difficulty_label: "中级", started_at: "2026-09-28 09:12", review_status: "done", score: 88 },
  { session_id: "s_1002", trainer_uid: "u_9f2a", case_title: "网购商品质量问题", case_summary: "收到货后发现与描述不符，商家拒绝退货。", difficulty_label: "初级", started_at: "2026-09-27 15:40", review_status: "done", score: 73 },
  { session_id: "s_1003", trainer_uid: "u_31b8", case_title: "租房押金纠纷", case_summary: "退租时房东以墙体污损为由克扣押金。", difficulty_label: "中级", started_at: "2026-09-29 19:30", review_status: "pending", score: null },
  { session_id: "s_1004", trainer_uid: "u_31b8", case_title: "美容整形效果争议", case_summary: "术后效果与宣传严重不符，消费者要求赔偿。", difficulty_label: "高级", started_at: "2026-09-26 14:22", review_status: "done", score: 65 },
  { session_id: "s_1005", trainer_uid: "u_6c4d", case_title: "预付费会员卡退费", case_summary: "餐饮店充值后闭店，余额无法退回。", difficulty_label: "初级", started_at: "2026-09-27 10:05", review_status: "done", score: 91 },
  { session_id: "s_1006", trainer_uid: "u_6c4d", case_title: "家电售后延保纠纷", case_summary: "延保期内故障，售后以人为损坏为由拒修。", difficulty_label: "中级", started_at: "2026-09-25 16:50", review_status: "done", score: 79 },
  { session_id: "s_1007", trainer_uid: "u_2e7f", case_title: "培训机构退费", case_summary: "报名课程后对教学质量不满要求退费。", difficulty_label: "初级", started_at: "2026-09-24 11:00", review_status: "none", score: null },
  { session_id: "s_1008", trainer_uid: "u_2e7f", case_title: "二手车买卖合同", case_summary: "卖家隐瞒事故车况引发合同纠纷。", difficulty_label: "高级", started_at: "2026-09-22 09:30", review_status: "done", score: 57 },
  { session_id: "s_1009", trainer_uid: "u_4b9c", case_title: "快递丢件理赔", case_summary: "高价值包裹丢失，快递公司只愿按运费赔偿。", difficulty_label: "中级", started_at: "2026-09-25 13:12", review_status: "pending", score: null },
  { session_id: "s_1010", trainer_uid: "u_4b9c", case_title: "酒店预订退款", case_summary: "不可抗力取消行程，平台拒绝全额退款。", difficulty_label: "初级", started_at: "2026-09-20 18:44", review_status: "done", score: 84 },
  { session_id: "s_1011", trainer_uid: "u_8a11", case_title: "手机三包换机", case_summary: "保修期内多次维修仍故障，要求换机被拒。", difficulty_label: "中级", started_at: "2026-09-13 10:20", review_status: "done", score: 70 },
];

// ============ 工具 ============

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function maskPhone(phone) {
  const p = String(phone);
  return p.length >= 7 ? `${p.slice(0, 3)}****${p.slice(-4)}` : p;
}

export function avatarInitial(u) {
  return u.nickname ? u.nickname[0] : String(u.phone).slice(-2);
}

export function avatarIndex(phone) {
  return [...String(phone)].reduce((a, c) => a + (Number(c) || 0), 0) % 6;
}

// 演示"距今"：数据里最后登录都在 2026-09，以 9/30 为今天
export function relTime(ts) {
  if (!ts) return "—";
  const day = Number(ts.slice(8, 10)) || 0;
  const hm = ts.slice(11, 16);
  if (day === 30) return `今天 ${hm}`;
  if (day === 29) return `昨天 ${hm}`;
  return `${30 - day} 天前`;
}

function summaryOneLine(s) {
  if (!s) return "";
  const t = String(s).trim();
  return t.length > 40 ? `${t.slice(0, 40)}…` : t;
}

export function historyFor(uid) {
  return DEMO_HISTORY.filter((h) => h.trainer_uid === uid);
}

export function userLabel(uid) {
  const u = DEMO_USERS.find((x) => x.uid === uid);
  return u ? u.nickname || maskPhone(u.phone) : uid;
}

// ============ 案例历史卡片（复用 history.css 的评分条） ============

export function reviewRailHtml(item) {
  const badge = reviewBadge(item.review_status, item.score);
  const scoreHtml = badge.score != null
    ? `<span class="history-item__rail-score">${badge.score}</span>`
    : "";
  return `
    <div class="history-item__rail history-item__rail--${badge.tone}">
      <i class="fa-solid ${badge.icon} history-item__rail-icon" aria-hidden="true"></i>
      ${scoreHtml}
      <span class="history-item__rail-label">${escapeHtml(badge.label)}</span>
    </div>`;
}

export function historyCardHtml(item, { showTrainer = false } = {}) {
  const summary = summaryOneLine(item.case_summary);
  const trainer = showTrainer ? `${escapeHtml(userLabel(item.trainer_uid))} · ` : "";
  return `
    <div class="history-item history-item--static">
      <div class="history-item__body">
        <div class="history-item__title">${escapeHtml(item.case_title)}</div>
        ${summary ? `<div class="history-item__summary">${escapeHtml(summary)}</div>` : ""}
        <div class="history-item__meta">
          <span>${trainer}${escapeHtml(item.started_at)}</span>
          ${item.difficulty_label ? `<span class="history-item__tag">${escapeHtml(item.difficulty_label)}</span>` : ""}
        </div>
      </div>
      ${reviewRailHtml(item)}
    </div>`;
}