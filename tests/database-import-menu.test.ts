// The database's Import button (#931, components/database-import-menu.tsx):
// a menu with the table import and "Dateien (je ein Eintrag)", which opens
// a file picker for several files and hands them to the drop flow (#905,
// DatabaseView's onFilesPick → the workspace's dropFilesOnDatabase). A
// plain <input type=file multiple>, so phones and the app's webview have it
// too. The end-to-end run is in tests/browser/database-drop.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/#page=p1" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  DOMRect: win.DOMRect,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { DatabaseImportMenu } = await import("../components/database-import-menu");

async function mount(props: Parameters<typeof DatabaseImportMenu>[0]) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(DatabaseImportMenu, props)));
  return { host, unmount: async () => act(async () => root.unmount()) };
}
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const item = (text: string) => [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.includes(text)) as HTMLElement | undefined;

test("the menu offers the table import and files as records; the files entry opens a picker for several files", async () => {
  let tables = 0;
  const picked: File[][] = [];
  const { host, unmount } = await mount({ onTable: () => tables++, onFiles: (files) => picked.push(files) });
  const trigger = host.querySelector("button")!;
  assert.equal(trigger.getAttribute("aria-label"), "Importieren");
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  assert.ok(input.multiple, "several files at once");
  assert.equal(input.getAttribute("accept"), null, "any file, as dropping");
  let opened = 0;
  input.click = () => void opened++;

  await act(async () => void press(trigger, "Enter"));
  assert.ok(item("CSV, Excel, Numbers oder Markdown"), "the table import");
  const files = item("Dateien (je ein Eintrag)");
  assert.ok(files, "files, one record each");
  await act(async () => void files!.click());
  assert.equal(opened, 1, "the picker opens from the tap");
  assert.equal(tables, 0);

  // What was picked goes on as it is, once; the input is cleared for the next pick.
  const chosen = [new win.File(["a"], "Scan.pdf", { type: "application/pdf" }), new win.File(["b"], "Foto.png", { type: "image/png" })];
  Object.defineProperty(input, "files", { configurable: true, value: chosen });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  assert.equal(picked.length, 1);
  assert.deepEqual(
    picked[0].map((f) => f.name),
    ["Scan.pdf", "Foto.png"],
  );
  // Nothing picked (cancelled): nothing happens.
  Object.defineProperty(input, "files", { configurable: true, value: [] });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  assert.equal(picked.length, 1);

  await act(async () => void press(trigger, "Enter"));
  await act(async () => void item("CSV, Excel, Numbers oder Markdown")!.click());
  assert.equal(tables, 1, "the table import as before");
  await unmount();
  document.body.replaceChildren();
});

test("without the files flow the button opens the table import straight away", async () => {
  let tables = 0;
  const { host, unmount } = await mount({ onTable: () => tables++ });
  const button = host.querySelector("button")!;
  assert.equal(button.getAttribute("aria-label"), "CSV, Excel, Numbers oder Markdown importieren");
  assert.equal(host.querySelector('input[type="file"]'), null);
  await act(async () => void button.click());
  assert.equal(tables, 1);
  await unmount();
  document.body.replaceChildren();
});
