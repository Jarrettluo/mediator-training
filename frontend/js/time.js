// 时间显示工具
// SQLite 的 CURRENT_TIMESTAMP 存的是 UTC（"YYYY-MM-DD HH:MM:SS"，无时区后缀）。
// 直接展示会比本地慢 8 小时（UTC+8）。这里先把 UTC 解析成 Date，再格式化为本地时间。

const pad = (n) => String(n).padStart(2, "0");

export function formatUtcTimestamp(s) {
  if (!s) return "";
  let iso = String(s).trim().replace(" ", "T");
  // 只在缺少时区标记时补 Z（SQLite 原文没有；已带 Z 或 ±偏移的 ISO 不动）
  if (!/[zZ]$/.test(iso) && !/[+-]\d{2}:?\d{2}$/.test(iso)) iso += "Z";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(s).slice(0, 16);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}