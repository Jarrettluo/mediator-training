import assert from "node:assert/strict";
import test from "node:test";
import { formatUtcTimestamp, toUtcDate } from "./time.js";

test("空值返回空串", () => {
  assert.equal(formatUtcTimestamp(""), "");
  assert.equal(formatUtcTimestamp(null), "");
  assert.equal(formatUtcTimestamp(undefined), "");
});

test("合法 UTC 时间输出本地 YYYY-MM-DD HH:MM", () => {
  const out = formatUtcTimestamp("2026-01-02 03:04:05");
  assert.match(out, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("已带 Z 的 ISO 也能解析", () => {
  const out = formatUtcTimestamp("2026-01-02T03:04:05Z");
  assert.match(out, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("非法输入回退为原文截断", () => {
  assert.equal(formatUtcTimestamp("not-a-date"), "not-a-date");
});

test("toUtcDate 解析空格分隔的 SQLite UTC 串(规避 iOS Safari 无法解析)", () => {
  const d = toUtcDate("2026-01-02 03:04:05");
  assert.ok(d instanceof Date);
  assert.ok(!Number.isNaN(d.getTime()));
});

test("toUtcDate 对空/非法输入返回 null", () => {
  assert.equal(toUtcDate(""), null);
  assert.equal(toUtcDate(null), null);
  assert.equal(toUtcDate("not-a-date"), null);
});

test("toUtcDate 已带 Z 的 ISO 保留 UTC 语义", () => {
  const d = toUtcDate("2026-01-02T03:04:05Z");
  assert.ok(d instanceof Date);
  assert.equal(d.toISOString(), "2026-01-02T03:04:05.000Z");
});