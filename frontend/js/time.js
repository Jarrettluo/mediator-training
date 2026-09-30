// 时间显示工具
// SQLite 的 CURRENT_TIMESTAMP 存的是 UTC（"YYYY-MM-DD HH:MM:SS"，无时区后缀）。
// 直接展示会比本地慢 8 小时（UTC+8）。这里先把 UTC 解析成 Date，再格式化为本地时间。

const pad = (n) => String(n).padStart(2, "0");

/**
 * 把 SQLite UTC 时间串解析成 Date；无法解析返回 null。
 *
 * 兼容没有时区后缀的 "YYYY-MM-DD HH:MM:SS"：部分浏览器（iOS Safari）不解析
 * 空格分隔格式，这里统一补 T/换空格，再在缺少时区标记时补 Z。已带 Z 或
 * ±偏移的 ISO 不动。任何要拿这两个时间算间隔的地方都该走这里，别直接
 * `new Date(raw)`，否则 Safari 上会得到 Invalid Date。
 */
export function toUtcDate(s) {
  if (!s) return null;
  let iso = String(s).trim().replace(" ", "T");
  if (!/[zZ]$/.test(iso) && !/[+-]\d{2}:?\d{2}$/.test(iso)) iso += "Z";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatUtcTimestamp(s) {
  if (!s) return "";
  const d = toUtcDate(s);
  if (!d) return String(s).slice(0, 16);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}