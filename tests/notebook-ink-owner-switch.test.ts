import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { DEFAULT_PAPER } from "../modules/shared/notebook-paper";
import { emptyInk, parseInk, type InkDoc } from "../modules/shared/ink/model";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, navigator: win.navigator, location: win.location,
  localStorage: win.localStorage, sessionStorage: win.sessionStorage, HTMLElement: win.HTMLElement,
  PointerEvent: win.PointerEvent, DOMRect: win.DOMRect, Element: win.Element, Node: win.Node, ResizeObserver: win.ResizeObserver, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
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

const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
after(() => hooks.deregister());
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: NotebookView } = await import("../modules/notebooks/ui/notebook-view");

function mount(context: TestContext, pageId: string) {
  context.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const writes: { userId: string; base: number; doc: InkDoc }[] = [];
  const replies: Promise<Response>[] = [];
  let userId = "";
  context.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/recordings")) return Response.json({ canEdit: true, room: null, recordings: [], chunkBytes: 4096 });
    if (url.endsWith("/ink?surface=sheet") && init.body) {
      const { base, doc } = JSON.parse(String(init.body));
      writes.push({ userId, base, doc: parseInk(doc) });
      return replies.shift() ?? Response.json({ version: base + 1 });
    }
    if (url.endsWith("/ink")) return Response.json({ versions: {} });
    return Response.json([]);
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  context.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  function open(owner: string, version = 1, ink = emptyInk(), editable = true) {
    userId = owner;
    return act(async () => root.render(createElement(NotebookView, {
      pageId, userId, workspaceId: "workspace", editable, title: "Book", onError: assert.fail,
      notebook: {
        paper: DEFAULT_PAPER, canEdit: true,
        sheets: [{ id: "sheet", position: 0, paper: {}, background: null, ink, version }],
      },
    })));
  }
  async function draw(x: number) {
    const layer = host.querySelector<HTMLDivElement>(".notebook-sheet .ink-layer");
    assert.ok(layer);
    layer.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
    await act(async () => {
      for (const type of ["pointerdown", "pointerup"]) {
        layer.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "mouse", clientX: x, clientY: 40 }));
      }
    });
  }
  return {
    open, draw, writes, replies,
    notice: () => host.querySelector(".notebook-notice")?.textContent ?? "",
    count: () => host.querySelector(".notebook-sheet .ink-strokes")?.getAttribute("data-count"),
    tick: () => act(async () => context.mock.timers.tick(1200)),
    leave: () => act(async () => root.render(null)),
  };
}

test("only the returning notebook owner sees and saves the stroke drawn just before switching", async (context) => {
  const book = mount(context, "debounce");
  await book.open("A");
  await book.draw(20);
  assert.equal(book.count(), "1");
  await book.open("B");
  assert.equal(book.count(), "0");
  await book.tick();
  assert.equal(book.writes.length, 0);
  await book.open("A");
  assert.equal(book.count(), "1");
  await book.open("B");
  assert.equal(book.count(), "0");
  await book.leave();
  await book.open("A");
  assert.equal(book.count(), "1");
  await book.tick();
  assert.deepEqual(book.writes.map(({ userId, base }) => [userId, base]), [["A", 1]]);
  assert.equal(book.writes[0].doc.pages.sheet.length, 1);
});

const remote: InkDoc = { ...emptyInk(), pages: { sheet: [{ id: "remote", type: "pen", points: [1, 2, 0.5], width: 1, color: "#123456" }] } };

test("a returning owner needs edit access and keeps newer remote ink alongside the draft", async (context) => {
  const book = mount(context, "newer");
  await book.open("A");
  await book.draw(20);
  await book.open("B");
  await book.open("A", 2, remote, false);
  await book.tick();
  assert.equal(book.writes.length, 0);
  await book.open("A", 2, remote);
  assert.equal(book.count(), "2");
  await book.tick();
  assert.equal(book.writes.length, 1);
  assert.equal(book.writes[0].base, 2);
  assert.deepEqual(book.writes[0].doc.pages.sheet[0], remote.pages.sheet[0]);
});

for (const early of [false, true]) {
  test(`a late conflict keeps both strokes when the owner returns ${early ? "before" : "after"} the response`, async (context) => {
    const book = mount(context, early ? "early" : "late");
    const pending = Promise.withResolvers<Response>();
    book.replies.push(pending.promise);
    await book.open("A");
    await book.draw(20);
    await book.tick();
    const first = book.writes[0].doc.pages.sheet[0];
    await book.draw(60);
    await book.open("B");
    assert.equal(book.count(), "0");
    if (early) {
      await book.open("A");
      await book.tick();
      assert.equal(book.writes.length, 1);
    }
    const doc = { ...remote, pages: { sheet: [...remote.pages.sheet, first] } };
    await act(async () => pending.resolve(Response.json({ version: 3, doc, conflict: { by: "Other" } })));
    if (!early) {
      await book.tick();
      assert.equal(book.count(), "0");
      assert.equal(book.writes.length, 1);
      assert.equal(book.notice(), "");
      await book.open("A");
    }
    assert.equal(book.count(), "3");
    assert.match(book.notice(), /Other/);
    await book.tick();
    assert.deepEqual(book.writes.map(({ userId, base }) => [userId, base]), [["A", 1], ["A", 3]]);
    assert.deepEqual(book.writes[1].doc.pages.sheet.slice(0, 2), doc.pages.sheet);
    assert.equal(book.writes[1].doc.pages.sheet.length, 3);
  });
}

test("ordinary notebook leave still flushes immediately", async (context) => {
  const book = mount(context, "leave");
  await book.open("A");
  await book.draw(20);
  await book.leave();
  assert.deepEqual(book.writes.map(({ userId, base }) => [userId, base]), [["A", 1]]);
});

test("a failed request stays with A even when B also draws and saves on the sheet", async (context) => {
  const book = mount(context, "failed");
  const pending = Promise.withResolvers<Response>();
  book.replies.push(pending.promise);
  await book.open("A");
  await book.draw(20);
  await book.tick();
  await book.draw(60);
  await book.open("B");
  await act(async () => pending.resolve(Response.json({ error: "Denied" }, { status: 403 })));
  await book.draw(100);
  await book.tick();
  assert.deepEqual(book.writes.map(({ userId, doc }) => [userId, doc.pages.sheet.length]), [["A", 1], ["B", 1]]);
  const first = book.writes[0].doc.pages.sheet[0];
  const other = book.writes[1].doc.pages.sheet[0];
  assert.notEqual(first.id, other.id);
  await book.open("A", 2, book.writes[1].doc);
  assert.equal(book.count(), "3");
  await book.tick();
  assert.deepEqual(book.writes.map(({ userId, base }) => [userId, base]), [["A", 1], ["B", 1], ["A", 2]]);
  assert.deepEqual(book.writes[2].doc.pages.sheet.slice(0, 2), [other, first]);
});

test("a late acknowledgement cannot restore a stroke deleted remotely after that save", async (context) => {
  const book = mount(context, "deleted");
  const pending = Promise.withResolvers<Response>();
  book.replies.push(pending.promise);
  await book.open("A");
  await book.draw(20);
  await book.tick();
  await book.draw(60);
  await book.open("B");
  await book.open("A", 3, remote);
  await book.draw(100);
  await act(async () => pending.resolve(Response.json({ version: 2 })));
  await book.tick();
  assert.deepEqual(book.writes.map(({ userId, base }) => [userId, base]), [["A", 1], ["A", 3]]);
  const items = book.writes[1].doc.pages.sheet;
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], remote.pages.sheet[0]);
  assert.ok(items.every((item) => item.id !== book.writes[0].doc.pages.sheet[0].id));
});
