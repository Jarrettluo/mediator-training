// node --test 用的极简 DOM 打桩。零依赖，不引 jsdom。
// 只实现组件真正用到的部分：classList / dataset / querySelector(All) / append / remove。
import { readFile } from "node:fs/promises";

export class FakeClassList {
  constructor(owner) {
    this.owner = owner;
    this.values = new Set();
  }
  setFromClassName(value) {
    this.values = new Set(String(value || "").split(/\s+/).filter(Boolean));
  }
  add(...names) { names.forEach((n) => this.values.add(n)); }
  remove(...names) { names.forEach((n) => this.values.delete(n)); }
  contains(name) { return this.values.has(name); }
  toggle(name, force) {
    const on = force === undefined ? !this.values.has(name) : !!force;
    if (on) this.values.add(name); else this.values.delete(name);
    return on;
  }
  toString() { return [...this.values].join(" "); }
}

export class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.classList = new FakeClassList(this);
    this.dataset = {};
    this.attributes = {};
    this.children = [];
    this.parentElement = null;
    this._text = "";
    this.scrollTop = 0;
    this.value = "";
    this.disabled = false;
    this.hidden = false;
    this.style = {};
    this._html = "";
    this._listeners = {};
  }

  set className(v) { this.classList.setFromClassName(v); }
  get className() { return this.classList.toString(); }

  // 按真实 DOM 语义：textContent 读 = 所有子孙文本拼起来；写 = 清空子节点。
  // 气泡现在是「.bubble__who + 文本节点」，只断言 textContent 的旧用例要靠这个才能过。
  get textContent() {
    if (this.children.length) return this.children.map((c) => c.textContent).join("");
    return this._text;
  }
  set textContent(v) {
    this._text = String(v ?? "");
    this.children = [];
  }

  set innerHTML(v) { this._html = String(v); this.children = []; }
  get innerHTML() { return this._html; }

  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }

  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  }
  dispatch(type, event = {}) {
    (this._listeners[type] || []).forEach((fn) => fn(event));
  }

  get firstChild() { return this.children[0] || null; }

  append(...nodes) { nodes.forEach((n) => this.appendChild(n)); }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  // ref 为 null 时按 DOM 语义 append 到末尾。
  insertBefore(child, ref) {
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i >= 0) this.children.splice(i, 0, child);
    else this.children.push(child);
    child.parentElement = this;
    return child;
  }

  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    child.parentElement = null;
    return child;
  }

  remove() { if (this.parentElement) this.parentElement.removeChild(this); }

  // 注意：scrollHeight 是只读派生值，不能再在构造函数里赋值 ——
  // 原型上只有 getter 时，严格模式（ES module）下赋值会抛 TypeError。
  get scrollHeight() { return this.children.length; }

  /**
   * 支持 ".a.b" / "[data-x]" / "[data-x=\"v\"]" / 标签名，可逗号分隔多组。
   *
   * 不支持的形态（后代选择器、复合选择器 ".a[data-x=\"v\"]"、id、伪类等）**直接抛错**，
   * 而不是静默返回空 —— 否则测试会因为「找不到元素」而给出误导性的失败。
   */
  querySelectorAll(selector) {
    const raw = String(selector).split(",").map((s) => s.trim()).filter(Boolean);
    for (const g of raw) {
      const ok = /^\.[\w-]+(\.[\w-]+)*$/.test(g)          // .a.b
        || /^\[[\w-]+(="[^"]*")?\]$/.test(g)              // [data-x] / [data-x="v"]
        || /^[A-Za-z][\w-]*$/.test(g);                    // div / BUTTON
      if (!ok) {
        throw new Error(
          `FakeElement.querySelectorAll: 不支持的选择器 ${JSON.stringify(g)}。` +
          `只支持 ".a.b"、"[data-x]"、"[data-x=\\"v\\"]"、标签名，可用逗号分隔。`
        );
      }
    }
    const groups = raw;
    const matches = [];
    const hit = (node) => groups.some((g) => {
      if (g.startsWith(".")) {
        return g.split(".").slice(1).filter(Boolean)
          .every((n) => node.classList.contains(n));
      }
      if (g.startsWith("[") && g.endsWith("]")) {
        const [k, v] = g.slice(1, -1).split("=");
        const key = k.startsWith("data-")
          ? k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
          : null;
        const actual = key ? node.dataset[key] : node.attributes[k];
        return v === undefined ? actual !== undefined : actual === v.replace(/^"|"$/g, "");
      }
      return node.tagName === g.toUpperCase();
    });
    const visit = (node) => {
      for (const child of node.children) {
        if (hit(child)) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

/** 装好 globalThis.document 与 requestAnimationFrame。 */
export function installFakeDom() {
  globalThis.document = {
    createElement: (tag) => new FakeElement(tag),
    // chat-bubbles 用 createTextNode 装正文（气泡里先放 .bubble__who 再放正文）
    createTextNode: (text) => {
      const node = new FakeElement("#text");
      node.textContent = String(text ?? "");
      return node;
    },
    getElementById: () => null,
  };
  globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };
  return globalThis.document;
}

/** 读源文件并以 data: URL 导入（绕开相对路径解析）。 */
export async function loadModule(relativeUrl) {
  const source = await readFile(relativeUrl, "utf8");
  const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  return import(url);
}
