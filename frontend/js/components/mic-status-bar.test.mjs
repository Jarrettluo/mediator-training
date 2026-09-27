import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { MicStatusBar } = await loadModule(new URL("./mic-status-bar.js", import.meta.url));

test("starts in the idle echo state", () => {
  const bar = new MicStatusBar();
  const echo = bar.element.querySelector(".asr-echo");
  assert.equal(echo.classList.contains("asr-echo--active"), false);
  assert.equal(echo.textContent, "等待调解员发言…");
});

test("setEcho shows the transcript and marks the echo active", () => {
  const bar = new MicStatusBar();
  bar.setEcho("王女士您好");
  const echo = bar.element.querySelector(".asr-echo");
  assert.equal(echo.textContent, "王女士您好");
  assert.equal(echo.classList.contains("asr-echo--active"), true);
});

test("setEchoIdle returns to the placeholder", () => {
  const bar = new MicStatusBar();
  bar.setEcho("王女士您好");
  bar.setEchoIdle();
  assert.equal(bar.element.querySelector(".asr-echo").textContent, "等待调解员发言…");
});

test("setActive changes the label and the data-role used for colouring", () => {
  const bar = new MicStatusBar();
  bar.setActive("operator", "陈总");
  assert.equal(bar.element.dataset.role, "operator");
  assert.equal(bar.element.querySelector(".mic-bar__label").textContent, "正在对陈总说");
});

test("setPaused swaps the label without losing the active role", () => {
  const bar = new MicStatusBar();
  bar.setActive("consumer", "王女士");
  bar.setPaused(true);
  assert.equal(bar.element.querySelector(".mic-bar__label").textContent, "对方正在说话…");
  assert.equal(bar.element.classList.contains("mic-bar--paused"), true);

  bar.setPaused(false);
  assert.equal(bar.element.querySelector(".mic-bar__label").textContent, "正在对王女士说");
  assert.equal(bar.element.classList.contains("mic-bar--paused"), false);
});
