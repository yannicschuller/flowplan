// Found in the review of the sync with upstream 59fc4c9c: the booking
// calendar loads the month it shows, a failed read of kept changes is not
// "nothing kept", and a new file version cancelled while it is checked is
// not sent. A slow save of one new record leaves the next draft alone.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, navigator: win.navigator,
  localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
  NodeFilter: win.NodeFilter, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, DOMRect: win.DOMRect,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SlotPicker } = await import("../modules/appointments/ui/slot-picker");
const { NewVersionDialog } = await import("../modules/file-versions/ui/file-versions-dialog");
const { PhoneQuickAdd } = await import("../modules/screens/ui/database-phone");
const { phoneNewAction } = await import("../modules/ui/ui/phone-new-action");
const { readPart } = await import("../modules/unsent/ui/unsent-store");
hooks.deregister();

async function mount(t: TestContext, component: React.ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => root.render(component));
}
const settle = () => act(async () => await new Promise((done) => setTimeout(done, 20)));

test("the booking calendar loads the month it opens on, also when the first free time is in the visitor's next month", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-30T16:00:00Z") });
  const slots = ["2026-07-01T01:00:00Z", "2026-07-08T01:00:00Z"].map((s) => Date.parse(s));
  const load = async (from: number, to: number) => slots.filter((s) => s >= from && s < to);
  await mount(t, h(SlotPicker, { load, zone: "Asia/Tokyo", onZone: () => {}, lastDay: Date.parse("2026-07-20T00:00:00Z"), start: null, onPick: () => {} }));
  await settle();
  const day = document.querySelector<HTMLButtonElement>('[data-date="2026-07-08"]');
  assert.ok(day, "July is shown");
  assert.match(day.className, /booking-day/);
  assert.notEqual(day.getAttribute("aria-disabled"), "true");
  assert.equal(day.disabled, false);
});

test("a kept change whose store can not be read is not taken for a missing one", async (t) => {
  class Transaction {
    oncomplete = () => {};
    onabort = () => {};
    constructor(outcome: "complete" | "abort") {
      setTimeout(() => (outcome === "complete" ? this.oncomplete() : this.onabort()));
    }
    objectStore = () => ({ get: () => ({ result: undefined }) });
  }
  class Opening {
    onsuccess = () => {};
    result;
    constructor(outcome: "complete" | "abort") {
      this.result = { transaction: () => new Transaction(outcome), close: () => {} };
      setTimeout(() => this.onsuccess());
    }
  }
  const install = (outcome: "complete" | "abort") =>
    Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open: () => new Opening(outcome) } });
  t.after(() => Reflect.deleteProperty(globalThis, "indexedDB"));
  install("abort");
  assert.equal(await readPart("k"), null);
  install("complete");
  assert.deepEqual(await readPart("k"), { part: null });
});

test("a new file version cancelled while it is checked is not sent", async (t) => {
  const checked = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => checked.promise);
  let sent = 0;
  class Upload {
    upload = {};
    constructor() {
      sent++;
    }
    open() {}
    send() {}
    abort() {}
    setRequestHeader() {}
    addEventListener() {}
  }
  Object.defineProperty(globalThis, "XMLHttpRequest", { configurable: true, value: Upload });
  t.after(() => Reflect.deleteProperty(globalThis, "XMLHttpRequest"));
  let closed = 0;
  await mount(t, h(NewVersionDialog, { file: { id: "f1", name: "a.txt" }, chosen: new File(["new"], "a.txt", { type: "text/plain" }), quiet: false, onClose: () => closed++ }));
  const cancel = Array.from(document.querySelectorAll("button")).find((b) => b.textContent.trim() === "Cancel");
  assert.ok(cancel);
  await act(async () => cancel.click());
  assert.equal(closed, 1);
  checked.resolve(Response.json({ id: "f1", name: "a.txt", mime: "text/plain", canChange: true, linkedPages: 0, limits: { max: 10, days: 0 }, versions: [{ id: null, annotated: false, mime: "text/plain", name: "a.txt" }] }));
  await settle();
  assert.equal(sent, 0);
});

test("a slow save of a closed phone sheet leaves the next draft alone", async (t) => {
  const first = Promise.withResolvers<boolean>();
  const titles: string[] = [];
  const onSave = (title: string) => {
    titles.push(title);
    return first.promise;
  };
  await mount(t, h(PhoneQuickAdd<boolean>, { fields: [], titleName: "Name", editor: () => null, preview: () => null, onSave }));
  const open = () => act(async () => phoneNewAction()?.run());
  const input = () => document.querySelector<HTMLInputElement>(".phone-quick-title");
  const type = (text: string) =>
    act(async () => {
      const field = input();
      assert.ok(field);
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")?.set?.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await open();
  await type("A");
  const save = Array.from(document.querySelectorAll("button")).find((b) => b.textContent.trim() === "Save");
  assert.ok(save);
  await act(async () => save.click());
  assert.deepEqual(titles, ["A"]);
  await open();
  await type("B");
  first.resolve(true);
  await settle();
  assert.equal(input()?.value, "B");
});
