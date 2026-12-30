import test from "node:test";
import assert from "node:assert/strict";
import { renderGenericServiceForm } from "./generic-form-renderer.js";

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...names) { names.forEach(name => this.values.add(name)); }
  remove(...names) { names.forEach(name => this.values.delete(name)); }
  toggle(name, force) {
    const shouldAdd = force === undefined ? !this.values.has(name) : Boolean(force);
    if (shouldAdd) this.values.add(name); else this.values.delete(name);
    return shouldAdd;
  }
  contains(name) { return this.values.has(name); }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toLowerCase();
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.classList = new FakeClassList();
    this.className = "";
    this.value = "";
    this.textContent = "";
    this.innerHTML = "";
    this.disabled = false;
    this.listeners = {};
  }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  add(option) { this.appendChild(option); }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(item => item !== this);
  }
  insertAdjacentElement(_position, element) {
    if (this.parentElement) {
      const siblings = this.parentElement.children;
      const index = siblings.indexOf(this);
      element.parentElement = this.parentElement;
      siblings.splice(index + 1, 0, element);
    }
  }
  querySelector(selector) {
    const matches = element => {
      if (selector.startsWith(".")) return String(element.className || "").split(/\s+/).includes(selector.slice(1));
      if (selector === 'button[type="submit"]') return element.tagName === "button" && element.type === "submit";
      return false;
    };
    return this.children.find(matches) || null;
  }
}

class FakeOption {
  constructor(text, value) { this.textContent = text; this.value = value; this.tagName = "option"; this.children = []; }
}

function createFixture() {
  const form = new FakeElement("form");
  const title = new FakeElement("h2");
  title.id = "generic-service-form-title";
  const grid = new FakeElement("div");
  grid.id = "generic-service-form-grid";
  const submit = new FakeElement("button");
  submit.type = "submit";
  form.append(title, grid, submit);
  const nodes = new Map([
    ["generic-service-form", form],
    ["generic-service-form-grid", grid],
    ["generic-service-form-title", title]
  ]);
  return { form, grid, title, documentRef: { getElementById: id => nodes.get(id) || null, createElement: tag => new FakeElement(tag) } };
}

const baseDependencies = fixture => ({
  documentRef: fixture.documentRef,
  OptionCtor: FakeOption,
  showMessage: () => {},
  isBvnModificationService: name => /BVN/i.test(name) && /Mod/i.test(name),
  isNinModificationService: name => /NIN/i.test(name) && /Mod/i.test(name),
  loadNigeriaLgas: async () => [],
  populateLgaSelect: () => {},
  logger: { error() {} }
});

test("returns false when the target form elements are absent", () => {
  assert.equal(renderGenericServiceForm({ name: "Example", form_schema: [{ key: "name" }] }, {}, false, {
    documentRef: { getElementById: () => null }, OptionCtor: FakeOption
  }), false);
});

test("reports an unconfigured schema without rendering a partial form", () => {
  const fixture = createFixture();
  const messages = [];
  const dependencies = baseDependencies(fixture);
  dependencies.showMessage = (...args) => messages.push(args);
  assert.equal(renderGenericServiceForm({ name: "Example", form_schema: [] }, {}, false, dependencies), false);
  assert.equal(messages.length, 1);
  assert.equal(messages[0][2], "generic-service-form-msg");
  assert.equal(fixture.grid.children.length, 0);
});

test("renders ordinary schema fields and keeps sensitive saved values hidden", () => {
  const fixture = createFixture();
  const service = {
    name: "Customer Application",
    form_schema: [
      { key: "full_name", label: "Full name", type: "text", required: true },
      { key: "bvn_number", label: "BVN number", type: "text" },
      { key: "reason", label: "Reason", type: "textarea" },
      { key: "choice", label: "Choose", type: "select", options: ["One", "Two"] }
    ]
  };
  assert.equal(renderGenericServiceForm(service, { full_name: "Ada", bvn_number: "123", reason: "Update" }, false, baseDependencies(fixture)), true);
  const controls = fixture.grid.children.filter(item => item.tagName === "div").map(item => item.children[1]);
  assert.equal(controls[0].value, "Ada");
  assert.equal(controls[1].value, "");
  assert.equal(controls[2].value, "Update");
  assert.equal(controls[3].children.length, 3);
  assert.equal(fixture.title.textContent, "Customer Application application");
  assert.equal(fixture.form.style.display, "block");
});

test("preserves identity modification guidance and processing note", () => {
  const fixture = createFixture();
  const service = {
    name: "BVN DOB Modification",
    form_schema: [
      { key: "old_dob", label: "Old Records - Date of Birth", group: "Old Records", type: "date" },
      { key: "new_dob", label: "New Records - Date of Birth", group: "New Records", type: "date" }
    ]
  };
  assert.equal(renderGenericServiceForm(service, {}, false, baseDependencies(fixture)), true);
  assert.equal(fixture.title.textContent, "BVN DOB Mod. application");
  assert.equal(fixture.title.classList.contains("bvn-modification-form-title"), true);
  assert.ok(fixture.form.querySelector(".bvn-modification-intro"));
  assert.ok(fixture.form.querySelector(".application-processing-note"));
  assert.ok(fixture.grid.children.some(item => item.classList.contains("bvn-old-record-heading")));
});


test("applies numeric 11-digit constraints to BVN, NIN and phone fields", () => {
  const fixture = createFixture();
  const service = {
    name: "BVN Name Mod.",
    form_schema: [
      { name: "bvn", label: "BVN", type: "text", required: true },
      { name: "nin", label: "NIN", type: "text", required: true },
      { name: "phone_no", label: "Phone number", type: "tel", required: true }
    ]
  };
  assert.equal(renderGenericServiceForm(service, {}, false, baseDependencies(fixture)), true);
  const controls = fixture.grid.children
    .filter(item => item.tagName === "div")
    .map(item => item.children[1]);
  for (const control of controls) {
    assert.equal(control.type, "tel");
    assert.equal(control.inputMode, "numeric");
    assert.equal(control.pattern, "[0-9]{11}");
    assert.equal(control.minLength, 11);
    assert.equal(control.maxLength, 11);
    assert.equal(control.required, true);
  }
});
