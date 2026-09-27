import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { RoleSwitcher } = await loadModule(
  new URL("./role-switcher.js", import.meta.url)
);

const NPCS = [
  { npc_id: "consumer", name: "王女士", display_name: "消费者", role_label: "王女士", avatar: "assets/avatars/consumer_wang.svg" },
  { npc_id: "operator", name: "培训机构负责人", display_name: "经营者", role_label: "陈总", avatar: "assets/avatars/operator_chen.svg" },
];

function makeSwitcher() {
  const switched = [];
  const el = new RoleSwitcher({ npcs: NPCS, onSwitch: (id) => switched.push(id) });
  return { el, switched };
}

test("renders one tab per npc with its role_label", () => {
  const { el } = makeSwitcher();
  const tabs = el.element.querySelectorAll(".switcher__tab");
  assert.equal(tabs.length, 2);
  assert.equal(tabs[0].querySelector(".switcher__name").textContent, "王女士");
  assert.equal(tabs[1].querySelector(".switcher__name").textContent, "陈总");
});

test("setActive marks exactly one tab and sets data-role for colouring", () => {
  const { el } = makeSwitcher();
  el.setActive("operator");
  const tabs = el.element.querySelectorAll(".switcher__tab");
  assert.equal(tabs[0].classList.contains("switcher__tab--active"), false);
  assert.equal(tabs[1].classList.contains("switcher__tab--active"), true);
  assert.equal(el.element.dataset.role, "operator");
});

test("clicking a tab reports the npc id and clears that tab's unread", () => {
  const { el, switched } = makeSwitcher();
  el.setUnread("operator", 3);
  el.setActive("consumer");

  el.element.querySelectorAll(".switcher__tab")[1].dispatch("click");

  assert.deepEqual(switched, ["operator"]);
  assert.equal(el.element.querySelectorAll(".switcher__tab")[1]
    .querySelector(".switcher__badge"), null);
});

test("setUnread shows a badge and caps the display at 9+", () => {
  const { el } = makeSwitcher();
  el.setUnread("consumer", 3);
  let badge = el.element.querySelectorAll(".switcher__tab")[0].querySelector(".switcher__badge");
  assert.equal(badge.textContent, "3");

  el.setUnread("consumer", 12);
  badge = el.element.querySelectorAll(".switcher__tab")[0].querySelector(".switcher__badge");
  assert.equal(badge.textContent, "9+");

  el.setUnread("consumer", 0);
  assert.equal(el.element.querySelectorAll(".switcher__tab")[0]
    .querySelector(".switcher__badge"), null);
});

test("setPreview updates only the target tab and truncates long text", () => {
  const { el } = makeSwitcher();
  const long = "一".repeat(80);
  el.setPreview("consumer", long);
  el.setPreview("operator", "可以分期");

  const tabs = el.element.querySelectorAll(".switcher__tab");
  assert.equal(tabs[1].querySelector(".switcher__preview").textContent, "可以分期");
  assert.ok(tabs[0].querySelector(".switcher__preview").textContent.length <= 30);
});
