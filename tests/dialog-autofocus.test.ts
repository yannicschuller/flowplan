// A dialog opened from a record (itself a dialog): the record keeps the
// focus until the new one has mounted, so a field with autoFocus lost it to
// "Schließen" and what was typed went nowhere (#2006). components/ui.tsx
// Modal gives it back; dialogs without such a field stay as they were.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReactNode } from "react";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMParser"]) g[key] = (win as unknown as Record<string, unknown>)[key];
Object.assign(g, {
  window: win,
  EventTarget: win.EventTarget,
  getComputedStyle: win.getComputedStyle.bind(win),
  matchMedia: win.matchMedia.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
});
globalThis.fetch = (async () => new Response("{}", { headers: { "Content-Type": "application/json" } })) as typeof fetch;

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { Modal } = await import("../components/ui");
const { MathEditorDialog } = await import("../components/math-editor");
const { DiagramEditorDialog } = await import("../components/mermaid-editor");
const { default: EmojiPicker } = await import("../components/emoji-picker");

// Browsers send "focusout", with where the focus goes, before it moves; the
// record takes it back right there and the field never gets a "focusin".
// happy-dom moves the focus first and hid that.
const move = win.HTMLElement.prototype.focus;
let calls = 0;
win.HTMLElement.prototype.focus = function (this: InstanceType<typeof win.HTMLElement>) {
  const call = ++calls,
    before = win.document.activeElement;
  if (before && before !== this && before !== win.document.body) {
    before.dispatchEvent(new win.FocusEvent("focusout", { bubbles: true, relatedTarget: this as never }));
    if (call !== calls) return;
  }
  move.call(this);
};

const wait = () => new Promise((done) => setTimeout(done, 20));
const none = () => {};
// Opens `dialog` from a text, in a record or on a page, and says what has
// the focus: its label, or "dialog" for the dialog itself.
async function focusOf(dialog: ReactNode, { by = "keyboard", record = true }: { by?: "keyboard" | "pointer"; record?: boolean } = {}) {
  function Host() {
    const [open, setOpen] = React.useState(false);
    const inside = [h("textarea", { key: "text", "aria-label": "Text", onKeyDown: () => setOpen(true), onPointerDown: () => setOpen(true) }), h(React.Fragment, { key: "dialog" }, open ? dialog : null)];
    return record ? h(Modal, { open: true, onClose: none, title: "Eintrag", children: inside }) : h("main", null, inside);
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(h(Host)));
  const text = document.querySelector<HTMLTextAreaElement>("textarea")!;
  await act(async () => text.focus());
  await act(async () => void text.dispatchEvent(by === "keyboard" ? new KeyboardEvent("keydown", { key: "x", bubbles: true }) : new win.Event("pointerdown", { bubbles: true }) as unknown as Event));
  await act(wait);
  const active = document.activeElement as HTMLElement;
  const label = active.getAttribute("role") === "dialog" ? "dialog" : active.getAttribute("aria-label") || active.closest("label")?.textContent || active.tagName;
  await act(async () => root.unmount());
  await wait();
  host.remove();
  return label;
}
const modal = (children: ReactNode, props: Partial<Parameters<typeof Modal>[0]> = {}) => h(Modal, { open: true, onClose: none, title: "Darüber", ...props, children });
const field = (name: string, autoFocus = false) => h("input", { key: name, "aria-label": name, autoFocus });

test("a field with autoFocus has the focus, in a record as on a page, by keyboard and by pointer", async () => {
  const dialog = modal([field("Text"), field("Adresse", true)]);
  for (const record of [true, false]) for (const by of ["keyboard", "pointer"] as const) assert.equal(await focusOf(dialog, { record, by }), "Adresse", `${record} ${by}`);
});

test("without one nothing changes: ✕ by keyboard, the dialog itself by pointer (no keyboard on phones)", async () => {
  const dialog = modal([field("Name")]);
  for (const record of [true, false]) {
    assert.equal(await focusOf(dialog, { record, by: "keyboard" }), "Schließen");
    assert.equal(await focusOf(dialog, { record, by: "pointer" }), "dialog");
  }
});

test("a dialog that chooses by itself keeps its choice", async () => {
  const dialog = modal([field("Eins", true), field("Zwei")], {
    onOpenAutoFocus: (event) => {
      event.preventDefault();
      document.querySelector<HTMLElement>('[aria-label="Zwei"]')!.focus();
    },
  });
  assert.equal(await focusOf(dialog), "Zwei");
  // "No keyboard on touch": nothing is focused by it.
  assert.equal(await focusOf(modal([field("Eins")], { onOpenAutoFocus: (event) => event.preventDefault() })), "Text");
});

test("the dialogs of the text: formula, diagram, symbol", async () => {
  assert.equal(await focusOf(h(MathEditorDialog, { editor: null, target: { type: "mathBlock", expression: "" }, onClose: none } as never)), "LaTeX-Formel");
  assert.match(await focusOf(h(DiagramEditorDialog, { editor: null, target: { source: "" }, onClose: none })), /Mermaid/);
  assert.match(await focusOf(modal(h(EmojiPicker, { onSelect: async () => {} } as never))), /suchen/i);
});
