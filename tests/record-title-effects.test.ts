import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { Field } from "../modules/shared/types";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, HTMLElement: win.HTMLElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement, ResizeObserver: win.ResizeObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RowTitle, TypedTitle } = await import("../modules/screens/ui/record-title-editors");

function editor(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const render = (child: React.ReactElement | null) => act(async () => root.render(h(StrictMode, null, child)));
  const input = () => {
    const el = host.querySelector("textarea");
    assert.ok(el);
    return el;
  };
  const edit = (text: string) => act(async () => {
    const el = input();
    Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const key = (key: string, isComposing = false) => act(async () => {
    input().dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing }));
  });
  return { host, input, render, edit, key };
}

test("text keeps selection on rerender and saves the latest draft once when closed without blur", async (t) => {
  const { input, render, edit, key } = editor(t);
  const saved: string[] = [];
  const show = (version: number) => render(h(RowTitle, {
    value: "Initial", focus: true, onSave: (title) => saved.push(version + "/" + title),
  }));
  await show(1);
  const el = input();
  assert.ok(document.activeElement === el);
  assert.deepEqual([el.selectionStart, el.selectionEnd], [0, 7]);
  await edit("  東京   計画  ");
  el.setSelectionRange(2, 4);
  await show(2);
  assert.ok(input() === el);
  assert.deepEqual([el.selectionStart, el.selectionEnd], [2, 4]);
  await key("Escape");
  assert.deepEqual(saved, []);
  await render(null);
  assert.deepEqual(saved, ["2/東京 計画"]);
});

test("a remote text change replaces the draft and Enter followed by close saves only once", async (t) => {
  const { input, render, edit, key } = editor(t);
  const saved: string[] = [];
  const show = (value: string) => render(h(RowTitle, { value, focus: true, onSave: (title) => saved.push(title) }));
  await show("Initial");
  await edit("Local");
  await show("Remote");
  assert.equal(input().value, "Remote");
  await show("Initial");
  assert.equal(input().value, "Initial");
  await act(async () => input().blur());
  assert.deepEqual(saved, []);
  await act(async () => input().focus());
  await edit("   New   title  ");
  await key("Enter");
  assert.deepEqual(saved, ["New title"]);
  await render(null);
  assert.deepEqual(saved, ["New title"]);
});

const weight: Field = { id: "title", name: "Weight", type: "number", unit: "kg" };

test("typed titles follow clean updates and keep invalid input through blur and remote changes", async (t) => {
  const { host, input, render, edit, key } = editor(t);
  const saved: unknown[] = [];
  const show = (value: number) => render(h(TypedTitle, {
    value, field: weight, members: [], focus: false, onSave: (title) => saved.push(title),
  }));
  await show(12);
  const el = input();
  assert.match(el.value, /kg/);
  await act(async () => el.focus());
  assert.equal(el.value, "12");
  await show(14);
  assert.equal(el.value, "14");
  await edit("bad");
  await key("Enter");
  assert.ok(document.activeElement === el);
  assert.equal(el.getAttribute("aria-invalid"), "true");
  await act(async () => el.blur());
  await show(15);
  assert.equal(el.value, "bad");
  assert.ok(host.querySelector('[role="alert"]'));
  assert.deepEqual(saved, []);
  await act(async () => el.focus());
  await edit("");
  await show(16);
  assert.equal(el.value, "");
  assert.equal(host.querySelector('[role="alert"]'), null);
  await key("Enter");
  assert.deepEqual(saved, [null]);
  await render(null);
  assert.deepEqual(saved, [null]);
});

test("closing a typed title uses the latest options and save callback without a blur", async (t) => {
  const { input, render, edit } = editor(t);
  const saved: string[] = [];
  const show = (version: number, options: string[]) => render(h(TypedTitle, {
    value: "A", field: { id: "title", name: "Stage", type: "select", options }, members: [], focus: true,
    onSave: (title) => saved.push(version + "/" + title),
  }));
  await show(1, ["A"]);
  await edit("draft");
  await show(2, ["A", "Draft"]);
  assert.equal(input().value, "draft");
  assert.deepEqual(saved, []);
  await render(null);
  assert.deepEqual(saved, ["2/Draft"]);
});

test("IME Enter leaves both drafts focused until the completed input is blurred", async (t) => {
  const { input, render, edit, key } = editor(t);
  const saved: unknown[] = [];
  const onSave = saved.push.bind(saved);
  await render(h(RowTitle, { value: "Initial", focus: true, onSave }));
  await edit("か");
  await key("Enter", true);
  assert.ok(document.activeElement === input());
  assert.deepEqual(saved, []);
  await edit("完成");
  await act(async () => input().blur());
  assert.deepEqual(saved, ["完成"]);
  await render(h(TypedTitle, { value: 1, field: weight, members: [], focus: true, onSave }));
  await edit("3");
  await key("Enter", true);
  assert.ok(document.activeElement === input());
  assert.deepEqual(saved, ["完成"]);
  await edit("35");
  await act(async () => input().blur());
  assert.deepEqual(saved, ["完成", 35]);
});

test("refocusing before the typed save arrives keeps the spelling until the next server value", async (t) => {
  const { input, render, edit } = editor(t);
  const saved: unknown[] = [];
  const props = { field: weight, members: [], focus: true };
  const show = (value: number) => render(h(TypedTitle, { ...props, value, onSave: (title) => saved.push(title) }));
  await show(12);
  await edit("23 kg");
  await act(async () => input().blur());
  assert.deepEqual(saved, [23]);
  await act(async () => input().focus());
  assert.equal(input().value, "23 kg");
  await show(23);
  assert.equal(input().value, "23");
  await show(12);
  assert.equal(input().value, "12");
  await render(null);
  assert.deepEqual(saved, [23]);
});
