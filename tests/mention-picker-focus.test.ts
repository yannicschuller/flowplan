// "@" in a record's text (#2006): the record is a dialog of its own, and it
// takes the focus back from what opens above it with autoFocus. The search
// then had none (it went to "Schließen"), and what was typed after "@" was
// lost: no property of the record was ever found.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "FocusEvent", "MutationObserver"]) g[key] = (win as unknown as Record<string, unknown>)[key];
Object.assign(g, {
  window: win,
  EventTarget: win.EventTarget,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
});
const PAGE = "1b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
  ROW = "2b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
globalThis.fetch = (async () =>
  new Response(JSON.stringify({ rows: [], properties: [{ id: "town", property: "Hauptsiedlung", type: "text", record: "Szene", text: "Crestvale" }] }), { headers: { "Content-Type": "application/json" } })) as typeof fetch;

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { Modal } = await import("../components/ui");
const { MentionPicker } = await import("../components/mention-picker");

const own = { pageId: PAGE, rowId: ROW, fields: [{ id: "town", name: "Hauptsiedlung" }, { id: "secret", name: "Hauptgrund" }] };
function Record() {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  return h(Modal, {
    open: true,
    onClose: () => {},
    title: "Eintrag",
    children: [
      h("textarea", { key: "text", onKeyDown: () => setOpen(true) }),
      h(MentionPicker, { key: "picker", open, query, onQuery: setQuery, onPick: () => {}, onClose: () => setOpen(false), pages: [], members: [], own }),
    ],
  });
}

test("@ in a record: the search has the focus, and typing finds the record's own properties", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(h(Record)));
  const text = document.querySelector("textarea")!;
  await act(async () => text.focus());
  await act(async () => void text.dispatchEvent(new KeyboardEvent("keydown", { key: "@", bubbles: true })));
  await act(async () => new Promise((done) => setTimeout(done, 20)));
  const search = document.querySelector<HTMLInputElement>("input[role=combobox]")!;
  assert.ok(search);
  assert.equal(document.activeElement?.getAttribute("aria-label"), search.getAttribute("aria-label"));
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(search, "haupt");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => new Promise((done) => setTimeout(done, 50)));
  // With its value; not the property the server does not show this person.
  assert.deepEqual([...document.querySelectorAll(".reference-property")].map((b) => b.textContent), ["HauptsiedlungCrestvale"]);
  await act(async () => root.unmount());
});
