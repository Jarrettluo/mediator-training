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

test("renders one peer per npc with its speak name", () => {
  const { view } = make();
  const peers = view.element.querySelectorAll(".call__peer");
  assert.equal(peers.length, 2);
  assert.equal(peers[0].querySelector(".call__name").textContent, "王女士");
  assert.equal(peers[1].querySelector(".call__name").textContent, "陈总");
});

test("tapping a peer reports the npc id (same as tapping the top tab)", () => {
  const { view, picked } = make();
  view.element.querySelectorAll(".call__peer")[1].dispatch("click");
  assert.deepEqual(picked, ["operator"]);
});

test("setActive marks exactly one peer", () => {
  const { view } = make();
  view.setActive("operator");
  const peers = view.element.querySelectorAll(".call__peer");
  assert.equal(peers[0].classList.contains("call__peer--active"), false);
  assert.equal(peers[1].classList.contains("call__peer--active"), true);
});

test("setSpeaking toggles the pulse class and the tag", () => {
  const { view } = make();
  view.setSpeaking("consumer");
  const peers = view.element.querySelectorAll(".call__peer");
  assert.equal(peers[0].classList.contains("call__peer--speaking"), true);
  assert.equal(peers[0].querySelector(".call__tag").hidden, false);
  assert.equal(peers[1].classList.contains("call__peer--speaking"), false);
  assert.equal(peers[1].querySelector(".call__tag").hidden, true);

  view.setSpeaking(null);
  assert.equal(peers[0].classList.contains("call__peer--speaking"), false);
});

test("setMicOpen lights the mediator chip", () => {
  const { view } = make();
  view.setMicOpen(true);
  assert.equal(view.element.querySelector(".call__me").classList.contains("call__me--live"), true);
  view.setMicOpen(false);
  assert.equal(view.element.querySelector(".call__me").classList.contains("call__me--live"), false);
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
