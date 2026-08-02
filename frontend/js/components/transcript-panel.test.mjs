import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  setFromClassName(value) {
    this.values = new Set(String(value || "").split(/\s+/).filter(Boolean));
  }

  add(...names) {
    names.forEach((name) => this.values.add(name));
  }

  remove(...names) {
    names.forEach((name) => this.values.delete(name));
  }

  contains(name) {
    return this.values.has(name);
  }

  toString() {
    return [...this.values].join(" ");
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.classList = new FakeClassList();
    this.children = [];
    this.parentElement = null;
    this.textContent = "";
    this.scrollTop = 0;
  }

  set className(value) {
    this.classList.setFromClassName(value);
  }

  get className() {
    return this.classList.toString();
  }

  set innerHTML(value) {
    this.children = [];
    if (value.includes("transcript-panel__list")) {
      const list = new FakeElement("div");
      list.className = "transcript-panel__list";
      this.appendChild(list);
    }
  }

  get scrollHeight() {
    return this.children.length;
  }

  get firstChild() {
    return this.children[0] || null;
  }

  append(...children) {
    children.forEach((child) => this.appendChild(child));
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentElement = null;
    return child;
  }

  remove() {
    if (this.parentElement) this.parentElement.removeChild(this);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const groups = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const matches = [];

    const visit = (node) => {
      for (const child of node.children) {
        for (const group of groups) {
          const required = group
            .split(".")
            .slice(1)
            .filter(Boolean);
          if (required.every((name) => child.classList.contains(name))) {
            matches.push(child);
            break;
          }
        }
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
}

globalThis.document = {
  createElement: (tagName) => new FakeElement(tagName),
};

const source = await readFile(new URL("./transcript-panel.js", import.meta.url), "utf8");
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const { TranscriptPanel } = await import(moduleUrl);

function getEntries(panel, role) {
  return panel.element
    .querySelector(".transcript-panel__list")
    .querySelectorAll(`.transcript-entry--${role}`);
}

function getBody(entry) {
  return entry.querySelector(".transcript-entry__body").textContent;
}

test("interrupt freezes visible text and ignores delayed deltas until a new response", () => {
  const panel = new TranscriptPanel();

  panel.appendDelta("consumer", "已经");
  panel.appendDelta("consumer", "听到");
  panel.interrupt("consumer");
  panel.appendDelta("consumer", "不应出现");

  let entries = getEntries(panel, "consumer");
  assert.equal(entries.length, 1);
  assert.equal(getBody(entries[0]), "已经听到");

  panel.beginStream("consumer");
  panel.appendDelta("consumer", "新回答");

  entries = getEntries(panel, "consumer");
  assert.equal(entries.length, 2);
  assert.equal(getBody(entries[0]), "已经听到");
  assert.equal(getBody(entries[1]), "新回答");
});

test("final transcript replaces its streaming row instead of adding a duplicate", () => {
  const panel = new TranscriptPanel();

  panel.appendDelta("operator", "部分文字");
  panel.add("operator", "完整文字", 1);

  const entries = getEntries(panel, "operator");
  assert.equal(entries.length, 1);
  assert.equal(getBody(entries[0]), "完整文字");
  assert.equal(entries[0].classList.contains("transcript-entry--streaming"), false);
});

test("interrupt removes a placeholder that has no spoken text", () => {
  const panel = new TranscriptPanel();

  panel.addPlaceholder("consumer");
  panel.interrupt("consumer");

  assert.equal(getEntries(panel, "consumer").length, 0);
});
