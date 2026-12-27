import assert from "node:assert/strict";
import test from "node:test";
import { installFakeDom, loadModule } from "../test-helpers/dom.mjs";

installFakeDom();
const { CallView, DEFAULT_HINT } = await loadModule(new URL("./call-view.js", import.meta.url));

const NPCS = [
  { npc_id: "consumer", name: "王女士", display_name: "消费者", role_label: "王女士", avatar: "assets/avatars/consumer_wang.jpg" },
  { npc_id: "operator", name: "培训机构负责人", display_name: "经营者", role_label: "陈总", avatar: "assets/avatars/operator_chen.jpg" },
];

function make() {
  const picked = [];
  let hung = 0;
  const view = new CallView({
    npcs: NPCS,
    names: { consumer: "王女士", operator: "陈总" },
    onPick: (id) => picked.push(id),
    onHangup: () => { hung++; },
  });
  return { view, picked, hung: () => hung };
}

test("renders three square tiles: two parties and the mediator in the middle row", () => {
  const { view } = make();
  const tiles = view.element.querySelectorAll(".call__tile");
  assert.equal(tiles.length, 3);
  const names = tiles.map((t) => t.querySelector(".call__name").textContent);
  assert.deepEqual(names, ["王女士", "陈总", "你"]);
  // 「你」那格带居中类，宽度在 CSS 里取一半
  assert.equal(tiles[2].classList.contains("call__tile--me"), true);
  // 每格都有三根声波线（平时 display:none，说话时才显示）
  assert.equal(view.element.querySelectorAll(".call__spk").length, 3);
  for (const spk of view.element.querySelectorAll(".call__spk")) {
    assert.equal(spk.querySelectorAll("i").length, 3);
  }
});

test("tapping a party tile reports its npc id (same as tapping the top tab)", () => {
  const { view, picked } = make();
  view.element.querySelectorAll(".call__tile")[0].dispatch("click");
  assert.deepEqual(picked, ["consumer"]);
});

test("the mediator tile is not clickable", () => {
  const { view, picked } = make();
  view.element.querySelectorAll(".call__tile")[2].dispatch("click");
  assert.deepEqual(picked, []);
});

test("the red hangup button calls onHangup (no confirmation dialog)",
  () => {
    const { view, hung } = make();
    view.element.querySelector(".call__hangup").dispatch("click");
    assert.equal(hung(), 1);
  });

test("setSpeaking lights the speaking tile only", () => {
  const { view } = make();
  view.setSpeaking("consumer");
  const tiles = view.element.querySelectorAll(".call__tile");
  assert.equal(tiles[0].classList.contains("call__tile--speaking"), true);
  assert.equal(tiles[1].classList.contains("call__tile--speaking"), false);
  assert.equal(tiles[2].classList.contains("call__tile--speaking"), false);

  view.setSpeaking("mediator");
  assert.equal(tiles[0].classList.contains("call__tile--speaking"), false);
  assert.equal(tiles[2].classList.contains("call__tile--speaking"), true);

  view.setSpeaking(null);
  assert.equal(view.element.querySelectorAll(".call__tile--speaking").length, 0);
});

test("setHint overrides the default hint and empty restores it", () => {
  const { view } = make();
  const hint = () => view.element.querySelector(".call__hint").textContent;
  assert.equal(hint(), DEFAULT_HINT);
  view.setHint("对方正在说话…");
  assert.equal(hint(), "对方正在说话…");
  view.setHint("");
  assert.equal(hint(), DEFAULT_HINT);
});

test("clock ticks and stops", async () => {
  const { view } = make();
  view.startClock();
  await new Promise((r) => setTimeout(r, 1100));
  const shown = view.element.querySelector(".call__time").textContent;
  assert.match(shown, /^00:0[01]$/);
  view.stopClock();
});
