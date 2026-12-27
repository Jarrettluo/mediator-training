import assert from "node:assert/strict";
import test from "node:test";

// --- 极简 WakeLock 打桩 ---
function makeSentinel() {
  const listeners = [];
  return {
    released: false,
    addEventListener(t, fn) { if (t === "release") listeners.push(fn); },
    async release() {
      this.released = true;
      listeners.forEach((fn) => fn());
    },
    _emitRelease() { this.released = true; listeners.forEach((fn) => fn()); },
  };
}

function install({ supported = true, fail = false } = {}) {
  const doc = {
    visibilityState: "visible",
    _listeners: {},
    addEventListener(t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn); },
    removeEventListener(t, fn) {
      this._listeners[t] = (this._listeners[t] || []).filter((f) => f !== fn);
    },
    _fire(t) { (this._listeners[t] || []).forEach((fn) => fn()); },
  };
  globalThis.document = doc;
  const calls = [];
  const fakeNav = supported
    ? {
        wakeLock: {
          request: async (type) => {
            calls.push(type);
            if (fail) throw new Error("NotAllowedError");
            return makeSentinel();
          },
        },
      }
    : {};
  // Node 24 的 navigator 是只读 getter，直接赋值会抛 TypeError，必须 defineProperty
  Object.defineProperty(globalThis, "navigator", {
    value: fakeNav,
    configurable: true,
    writable: true,
  });
  return { doc, calls };
}

const { ScreenLock } = await import(
  `data:text/javascript;base64,${Buffer.from(
    await (await import("node:fs/promises")).readFile(new URL("./screen-lock.js", import.meta.url), "utf8")
  ).toString("base64")}`
);

test("unsupported environment degrades quietly", async () => {
  install({ supported: false });
  const lock = new ScreenLock();
  assert.equal(lock.supported, false);
  assert.equal(await lock.start(), false);
  assert.equal(lock.active, false);
});

test("acquires a screen wake lock when supported", async () => {
  const { calls } = install();
  const lock = new ScreenLock();
  assert.equal(lock.supported, true);
  assert.equal(await lock.start(), true);
  assert.deepEqual(calls, ["screen"]);
  assert.equal(lock.active, true);
});

test("request rejection does not throw", async () => {
  install({ fail: true });
  const lock = new ScreenLock();
  assert.equal(await lock.start(), false);
  assert.equal(lock.active, false);
});

test("re-acquires after the browser releases it and page becomes visible again", async () => {
  const { doc, calls } = install();
  const lock = new ScreenLock();
  await lock.start();
  const first = lock._sentinel;
  first._emitRelease();
  assert.equal(lock.active, false);
  doc._fire("visibilitychange");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lock.active, true);
  assert.equal(calls.length, 2);
});

test("stop releases and stops listening", async () => {
  const { doc } = install();
  const lock = new ScreenLock();
  await lock.start();
  const sentinel = lock._sentinel;
  await lock.stop();
  assert.equal(sentinel.released, true);
  assert.equal(lock.active, false);
  doc._fire("visibilitychange");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lock.active, false);
});
