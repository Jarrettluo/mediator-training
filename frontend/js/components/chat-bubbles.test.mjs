import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { ChatBubbles } = await loadModule(new URL("./chat-bubbles.js", import.meta.url));

function bubblesOf(el, role) {
  return el.querySelectorAll(`.bubble--${role}`);
}

test("only the current role's messages are rendered", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "我们没钱", 1);
  b.addMessage("consumer", "我要退费", 1);

  assert.equal(bubblesOf(b.element, "operator").length, 0);
  assert.equal(bubblesOf(b.element, "consumer").length, 1);
  assert.equal(bubblesOf(b.element, "consumer")[0].textContent, "我要退费");
});

test("setRole re-renders the stored messages of the new role", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "我们没钱", 1);
  b.addMessage("consumer", "我要退费", 1);

  b.setRole("operator");
  assert.equal(b.role, "operator");
  assert.equal(bubblesOf(b.element, "operator").length, 1);
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
});

test("a placeholder is replaced by the final transcript, not appended to", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addPlaceholder("consumer");
  b.addMessage("consumer", "完整文字", 1);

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

  b.addMessage("operator", "部分文字完整版", 1);

  const bubbles = bubblesOf(b.element, "operator");
  assert.equal(bubbles.length, 1);
  assert.equal(bubbles[0].textContent, "部分文字完整版");
});

test("delta for a non-active role never touches the DOM", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.appendDelta("operator", "不该出现");
  assert.equal(bubblesOf(b.element, "operator").length, 0);
  assert.equal(bubblesOf(b.element, "consumer").length, 0);
});

test("lastMessage reflects the store regardless of the active view", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  b.addMessage("operator", "我们没钱", 2);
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

test("an empty view shows the empty hint", () => {
  const b = new ChatBubbles();
  b.setRole("consumer");
  assert.equal(b.element.querySelector(".chat-empty").hidden, false);
  b.addMessage("consumer", "您好", 1);
  assert.equal(b.element.querySelector(".chat-empty").hidden, true);
});
