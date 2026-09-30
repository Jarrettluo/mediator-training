// 评分分级与徽章配色。历史列表右侧评分条与详情页评审卡共用,保证两处配色一致。
// 阈值与标签改动只在这里改;类名里的 tone 与 theme.css 的 --score-* token 一一对应。

const BANDS = [
  { min: 90, label: "优秀", tone: "excellent", icon: "fa-medal" },
  { min: 75, label: "良好", tone: "good", icon: "fa-medal" },
  { min: 60, label: "及格", tone: "fair", icon: "fa-medal" },
  { min: 0, label: "需提升", tone: "poor", icon: "fa-triangle-exclamation" },
];

/** 把 0~100 分映射到等级档。score 非法(null/NaN/非数字)返回 null。 */
export function scoreBand(score) {
  if (typeof score !== "number" || Number.isNaN(score)) return null;
  const s = Math.max(0, Math.min(100, Math.round(score)));
  return BANDS.find((b) => s >= b.min) || BANDS[BANDS.length - 1];
}

/**
 * 由评审状态 + 分数生成徽章数据,供列表评分条与详情页评分标共用。
 *
 * @param {string|null|undefined} status  "done" / "pending" / "failed" / 无
 * @param {number|null|undefined} score
 * @returns {{status, label, tone, icon, score(仅 done 时) }}
 */
export function reviewBadge(status, score) {
  if (status === "pending") {
    return { status: "pending", label: "评分中", tone: "none", icon: "fa-hourglass-half", score: null };
  }
  if (status === "failed") {
    return { status: "failed", label: "评分失败", tone: "none", icon: "fa-triangle-exclamation", score: null };
  }
  const band = scoreBand(score);
  if (band) {
    return { status: "done", label: band.label, tone: band.tone, icon: band.icon, score: Math.round(score) };
  }
  return { status: "none", label: "未评分", tone: "none", icon: "fa-minus", score: null };
}

/** 把 0~100 分归一化到 0~100 的整数,用于渲染进度条宽度;非法返回 0。 */
export function clampScore(score) {
  if (typeof score !== "number" || Number.isNaN(score)) return 0;
  return Math.max(0, Math.min(100, Math.round(score)));
}