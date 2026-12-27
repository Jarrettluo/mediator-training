import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { CallView } = await loadModule(new URL("./call-view.js", import.meta.url));

const NPCS = [
  { npc_id: "consumer", name: "王女士", display_name: "消费者", role_label: "王女士", avatar: "assets/avatars/consumer_wang.svg" },
  { npc_id: "operator", name: "培训机构负责人", display_name: "经营者", role_label: "陈总", avatar: "assets/avatars/operator_chen.svg" },
];

function make() {
  const picked = [];
  const view = new CallView({ npcs: NPCS, names: { consumer: "王女士", operator: "陈总" }, onPick: (id) => picked.push(id) });
  return { view, picked };
}

test("renders three circles: two parties around the mediator", () => {
  const { view } = make();
  const peers = view.element.querySelectorAll(".call__peer");
  assert.equal(peers.length, 3);
  const names = peers.map((p) => p.querySelector(".call__name").textContent);
  assert.deepEqual(names, ["王女士", "调解员", "陈总"]);
  assert.equal(view.element.querySelectorAll(".call__bars").length, 3);
});

test("tapping a party circle reports its npc id (same as tapping the top tab)", () => {
  const { view, picked } = make();
  view.element.querySelectorAll(".call__peer")[0].dispatch("click");
  assert.deepEqual(picked, ["consumer"]);
});

test("setActive marks exactly one party", () => {
  const { view } = make();
  view.setActive("operator");
  const peers = view.element.querySelectorAll(".call__peer");
  assert.equal(peers[0].classList.contains("call__peer--active"), false);
  assert.equal(peers[2].classList.contains("call__peer--active"), true);
});

test("setSpeaking lights the pulse class on the speaker only", () => {
  const { view } = make();
  view.setSpeaking("consumer");
  const peers = view.element.querySelectorAll(".call__peer");
  assert.equal(peers[0].classList.contains("call__peer--speaking"), true);
  assert.equal(peers[1].classList.contains("call__peer--speaking"), false);
  assert.equal(peers[2].classList.contains("call__peer--speaking"), false);

  view.setSpeaking(null);
  assert.equal(peers[0].classList.contains("call__peer--speaking"), false);
});

test("a loud microphone level also counts as the mediator speaking", () => {
  const { view } = make();
  view.setSpeaking(null);
  view.setLevel("mediator", 0.5);
  assert.equal(view._speaking, "mediator");
  assert.equal(view.element.querySelectorAll(".call__peer")[1].classList.contains("call__peer--speaking"), true);
});

test("setMicOpen toggles the microphone class on the mediator circle", () => {
  const { view } = make();
  view.setMicOpen(true);
  assert.equal(view.element.querySelectorAll(".call__peer")[1].classList.contains("call__peer--mic"), true);
  view.setMicOpen(false);
  assert.equal(view.element.querySelectorAll(".call__peer")[1].classList.contains("call__peer--mic"), false);
});

test("bars grow when a level is reported and decay when it stops", async () => {
  const { view } = make();
  view.setSpeaking("consumer");
  view.setLevel("consumer", 0.9);
  view._tickLevels();
  const bars = view.element.querySelectorAll(".call__peer")[0].querySelector(".call__bars");
  const tall = bars.children.map((b) => parseFloat(b.style.height));
  assert.ok(tall.some((h) => h > 6), `expected a tall bar, got ${tall}`);

  view._levels.consumer = 0;
  for (let i = 0; i < 40; i++) view._tickLevels();
  const short = view._peers.get("consumer").bars.children.map((b) => parseFloat(b.style.height));
  assert.ok(short.every((h) => h <= 10), `expected quiet bars, got ${short}`);
});

test("setHint overrides the default hint and empty restores it", () => {
  const { view } = make();
  const hint = () => view.element.querySelector(".call__hint").textContent;
  const initial = hint();
  view.setHint("王女士，您先说说");
  assert.equal(hint(), "王女士，您先说说");
  view.setHint("");
  assert.equal(hint(), initial);
});

test("clock ticks and stops", async () => {
  const { view } = make();
  view.startClock();
  await new Promise((r) => setTimeout(r, 1100));
  const shown = view.element.querySelector(".call__time").textContent;
  assert.match(shown, /^00:0[01]$/);
  view.stopClock();
});
