import assert from "node:assert/strict";
import test from "node:test";
import { clampScore, reviewBadge, scoreBand } from "./score.js";

test("scoreBand 映射分数段边界", () => {
  assert.equal(scoreBand(100).label, "优秀");
  assert.equal(scoreBand(90).label, "优秀");
  assert.equal(scoreBand(89).label, "良好");
  assert.equal(scoreBand(75).label, "良好");
  assert.equal(scoreBand(74).label, "及格");
  assert.equal(scoreBand(60).label, "及格");
  assert.equal(scoreBand(59).label, "需提升");
  assert.equal(scoreBand(0).label, "需提升");
});

test("scoreBand 非法输入返回 null", () => {
  assert.equal(scoreBand(null), null);
  assert.equal(scoreBand(undefined), null);
  assert.equal(scoreBand(Number.NaN), null);
  assert.equal(scoreBand("90"), null);
});

test("scoreBand 越界分数被夹到 0~100 再定档", () => {
  assert.equal(scoreBand(150).label, "优秀");
  assert.equal(scoreBand(-5).label, "需提升");
});

test("reviewBadge: done 状态带分数", () => {
  const b = reviewBadge("done", 93);
  assert.equal(b.status, "done");
  assert.equal(b.label, "优秀");
  assert.equal(b.tone, "excellent");
  assert.equal(b.icon, "fa-medal");
  assert.equal(b.score, 93);
});

test("reviewBadge: pending / failed 状态", () => {
  assert.equal(reviewBadge("pending", null).label, "评分中");
  assert.equal(reviewBadge("pending", null).tone, "none");
  assert.equal(reviewBadge("failed", null).label, "评分失败");
});

test("reviewBadge: 无状态无分数 → 未评分", () => {
  const b = reviewBadge(undefined, undefined);
  assert.equal(b.status, "none");
  assert.equal(b.label, "未评分");
  assert.equal(b.tone, "none");
});

test("reviewBadge: 仅分数也可定档(status 缺失回顾老数据)", () => {
  const b = reviewBadge(null, 80);
  assert.equal(b.status, "done");
  assert.equal(b.label, "良好");
});

test("clampScore 夹到 0~100,非法返回 0", () => {
  assert.equal(clampScore(50), 50);
  assert.equal(clampScore(130), 100);
  assert.equal(clampScore(-10), 0);
  assert.equal(clampScore(NaN), 0);
  assert.equal(clampScore(null), 0);
  assert.equal(clampScore(88.6), 89);
});