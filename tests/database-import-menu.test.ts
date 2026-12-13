// The database's Import button (#931, modules/databases/ui/database-import-menu.tsx):
// a menu with the table import and "Dateien (je ein Eintrag)", which opens
// a file picker for several files and hands them to the drop flow (#905,
// DatabaseView's onFilesPick → the workspace's dropFilesOnDatabase). A
// plain <input type=file multiple>, so phones and the app's webview have it
// too. The end-to-end run is in tests/browser/database-drop.spec.ts.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/#page=p1" });
// A German page: the texts below are the German ones, not the default language.
win.document.documentElement.lang = "de";
const browser = {
  window: win,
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
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  ResizeObserver: win.ResizeObserver,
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
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { DatabaseImportMenu } = await import("../modules/databases/ui/database-import-menu");

async function mount(props: Parameters<typeof DatabaseImportMenu>[0]) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(DatabaseImportMenu, props)));
  return { host, unmount: async () => act(async () => root.unmount()) };
}
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const item = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes(text));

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
  input.addEventListener("click", () => { opened++; });

  await act(async () => {
    press(trigger, "Enter");
    return undefined;
  });
  assert.ok(item("CSV, Excel, Numbers oder Markdown"), "the table import");
  const files = item("Dateien (je ein Eintrag)");
  assert.ok(files, "files, one record each");
  await act(async () => {
    files!.click();
    return undefined;
  });
  assert.equal(opened, 1, "the picker opens from the tap");
  assert.equal(tables, 0);

  // What was picked goes on as it is, once; the input is cleared for the next pick.
  const chosen = [new win.File(["a"], "Scan.pdf", { type: "application/pdf" }), new win.File(["b"], "Foto.png", { type: "image/png" })];
  Object.defineProperty(input, "files", { configurable: true, value: chosen });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return undefined;
  });
  assert.equal(picked.length, 1);
  assert.deepEqual(
    picked[0].map((f) => f.name),
    ["Scan.pdf", "Foto.png"],
  );
  // Nothing picked (cancelled): nothing happens.
  Object.defineProperty(input, "files", { configurable: true, value: [] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return undefined;
  });
  assert.equal(picked.length, 1);

  await act(async () => {
    press(trigger, "Enter");
    return undefined;
  });
  await act(async () => {
    item("CSV, Excel, Numbers oder Markdown")!.click();
    return undefined;
  });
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
  await act(async () => {
    button.click();
    return undefined;
  });
  assert.equal(tables, 1);
  await unmount();
  document.body.replaceChildren();
});
