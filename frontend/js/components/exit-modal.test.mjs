import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { ExitModal } = await loadModule(new URL("./exit-modal.js", import.meta.url));

test("starts closed", () => {
  const m = new ExitModal({ onConfirm: () => {} });
  assert.equal(m.isOpen, false);
  assert.equal(m.element.hidden, true);
});

test("open and close toggle visibility", () => {
  const m = new ExitModal({ onConfirm: () => {} });
  m.open();
  assert.equal(m.isOpen, true);
  assert.equal(m.element.hidden, false);
  m.close();
  assert.equal(m.isOpen, false);
  assert.equal(m.element.hidden, true);
});

test("confirm calls onConfirm and closes", () => {
  let confirmed = 0;
  const m = new ExitModal({ onConfirm: () => { confirmed++; } });
  m.open();
  m.element.querySelector(".modal__confirm").dispatch("click");
  assert.equal(confirmed, 1);
  assert.equal(m.isOpen, false);
});

test("cancel closes without confirming", () => {
  let confirmed = 0;
  const m = new ExitModal({ onConfirm: () => { confirmed++; } });
  m.open();
  m.element.querySelector(".modal__cancel").dispatch("click");
  assert.equal(confirmed, 0);
  assert.equal(m.isOpen, false);
});

test("clicking the overlay closes without confirming", () => {
  let confirmed = 0;
  const m = new ExitModal({ onConfirm: () => { confirmed++; } });
  m.open();
  m.element.dispatch("click", { target: m.element });
  assert.equal(confirmed, 0);
  assert.equal(m.isOpen, false);
});

test("clicking inside the dialog does not close it", () => {
  const m = new ExitModal({ onConfirm: () => {} });
  m.open();
  m.element.querySelector(".modal__dialog").dispatch("click", {
    target: m.element.querySelector(".modal__dialog"),
  });
  assert.equal(m.isOpen, true);
});
