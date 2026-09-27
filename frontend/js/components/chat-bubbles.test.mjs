import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { ChatBubbles } = await loadModule(new URL("./chat-bubbles.js", import.meta.url));

function bubblesOf(el, speaker) {
  return el.querySelectorAll(`.bubble--${speaker}`);
}

test("only the current pocket's messages are rendered", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "operator", "我们没钱", 1);
  b.addMessage("consumer", "consumer", "我要退费", 1);

  assert.equal(bubblesOf(b.element, "operator").length, 0);
  assert.equal(bubblesOf(b.element, "consumer").length, 1);
  assert.equal(bubblesOf(b.element, "consumer")[0].textContent, "我要退费");
});

test("a mediator message renders in the pocket it was spoken to", () => {
  // 回归用例：早先按 speaker 分库时，mediator 的气泡永远渲染不出来。
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("consumer", "mediator", "王女士您好", 1);

  const bubbles = bubblesOf(b.element, "mediator");
  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].textContent, "王女士您好");
});

test("a mediator message for another pocket does not leak into the current view", () => {
  const b = new ChatBubbles();
  b.setRole("operator");
  b.addMessage("consumer", "mediator", "说给消费者的", 1);

  assert.equal(bubblesOf(b.element, "mediator").length, 0);
});

test("a mediator message arriving mid-stream goes BEFORE the NPC's streaming row", () => {
  // 回归用例：调解员先说、NPC 后回，但 ASR 整段落定晚于 NPC 开吐，
  // 曾经把调解员 append 到 NPC 之后，看起来像"NPC 抢翻了话"。
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.appendDelta("consumer", "我还要退款");                 // NPC 先开始流式
  b.addMessage("consumer", "mediator", "您先说完", 1);     // 调解员的整段转写这才到

  const bubbles = b.element.querySelectorAll(".bubble");
  assert.equal(bubbles.length, 2);                          // 仍是两行，没顶掉 NPC 的流式行
  assert.equal(bubbles[0].textContent, "您先说完");         // 调解员在前
  assert.equal(bubbles[0].classList.contains("bubble--mediator"), true);
  assert.equal(bubbles[1].textContent, "我还要退款");       // NPC 流式行保留在后
});

test("a mediator message arriving during a placeholder inserts before it", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addPlaceholder("consumer");
  b.addMessage("consumer", "mediator", "请说", 1);

  const bubbles = b.element.querySelectorAll(".bubble");
  assert.equal(bubbles[0].textContent, "请说");
  assert.equal(bubbles[0].classList.contains("bubble--mediator"), true);
  assert.equal(bubbles[1].textContent, "正在说话…");
});

test("setRole re-renders the stored messages of the new pocket", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "operator", "我们没钱", 1);
  b.addMessage("consumer", "consumer", "我要退费", 1);

  b.setRole("operator");
  assert.equal(b.role, "operator");
  assert.equal(bubblesOf(b.element, "operator").length, 1);
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
});

test("a placeholder is replaced by the final transcript, not appended to", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addPlaceholder("consumer");
  b.addMessage("consumer", "consumer", "完整文字", 1);

  const bubbles = bubblesOf(b.element, "consumer");
  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].textContent, "完整文字");
  assert.equal(bubbles[0].classList.contains("bubble--placeholder"), false);
});

test("a streaming row is replaced by its final transcript", () => {
  const b = new ChatBubbles();
  b.setRole("operator");
  b.appendDelta("operator", "部分");
  b.appendDelta("operator", "文字");
  assert.equal(bubblesOf(b.element, "operator")[0].textContent, "部分文字");

  b.addMessage("operator", "operator", "部分文字完整版", 1);

  const bubbles = bubblesOf(b.element, "operator");
  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].textContent, "部分文字完整版");
});

test("delta for a non-active pocket never touches the DOM", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.appendDelta("operator", "不该出现");
  assert.equal(bubblesOf(b.element, "operator").length, 0);
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
});

test("lastMessage reflects the store regardless of the active view", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "operator", "我们没钱", 2);
  assert.deepEqual(b.lastMessage("operator"), { role: "operator", text: "我们没钱", round: 2 });
  assert.equal(b.lastMessage("consumer"), null);
});

test("clearLastPlaceholder removes an unfilled placeholder", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addPlaceholder("consumer");
  b.clearLastPlaceholder();
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
});

test("switching away mid-stream discards the partial row", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.appendDelta("consumer", "说到一半");
  b.setRole("operator");
  b.setRole("consumer");

  // 流式行不入 store，切回来时应当消失；等整段 transcript 到达才重新出现。
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
  b.addMessage("consumer", "consumer", "说到一半，然后说完了", 1);
  assert.equal(bubblesOf(b.element, "consumer")[0].textContent, "说到一半，然后说完了");
});

test("an empty view shows the empty hint", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  assert.equal(b.element.querySelector(".chat-empty").hidden, false);
  b.addMessage("consumer", "consumer", "您好", 1);
  assert.equal(b.element.querySelector(".chat-empty").hidden, true);
});
