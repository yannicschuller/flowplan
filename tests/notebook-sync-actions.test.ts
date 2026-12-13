import assert from "node:assert/strict";
import { after, afterEach, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { InkDoc, InkStroke } from "../modules/shared/ink/model";

const calls: { url: string; body: string }[] = [];
const replies: Array<() => Promise<BrowserResponse>> = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const url = new URL(request.url);
      calls.push({ url: url.pathname + url.search, body: await request.text() });
      const reply = replies.shift();
      assert.ok(reply, request.url);
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, navigator: win.navigator, location: win.location, localStorage: win.localStorage,
  fetch: win.fetch.bind(win), Event: win.Event, CustomEvent: win.CustomEvent, HTMLElement: win.HTMLElement,
  Node: win.Node, Element: win.Element, IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h, createRef, useImperativeHandle } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useInkEditor } = await import("../modules/notebooks/ui/ink/use-ink-editor");
const { useSurfaceSync } = await import("../modules/notebooks/ui/ink/use-surface-sync");
const { useNotebookLive, usePresenting } = await import("../modules/notebooks/ui/use-notebook-live");
const { setPending } = await import("../modules/ui/offline-pending");
const { keptInk } = await import("../modules/offline/ui/offline-uploads");
const { emptyInk } = await import("../modules/shared/ink/model");

afterEach(() => {
  calls.length = 0;
  replies.length = 0;
  setPending([], []);
  localStorage.clear();
});
const stroke = (id: string): InkStroke => ({ id, type: "pen", points: [1, 2, 0.5], width: 1, color: "#123456" });
function ink(...ids: string[]): InkDoc {
  return { ...emptyInk(), pages: { sheet: ids.map(stroke) } };
}
function mount(context: TestContext) {
  context.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  context.after(async () => { await act(async () => root.unmount()); });
  return {
    render: (child: React.ReactNode) => act(async () => root.render(child)),
    tick: (ms: number) => act(async () => context.mock.timers.tick(ms)),
  };
}

function notebook(context: TestContext, page: string) {
  const mounted = mount(context);
  const ref = createRef<{ editor: ReturnType<typeof useInkEditor>; sync: ReturnType<typeof useSurfaceSync> }>();
  function Notebook({ pageId, canEdit, onConflict, poll }: Pick<Parameters<typeof useSurfaceSync>[0], "pageId" | "canEdit" | "onConflict" | "poll">) {
    const editor = useInkEditor(emptyInk());
    const sync = useSurfaceSync({ editor, pageId, canEdit, onConflict, poll, sizeOf: () => null });
    useImperativeHandle(ref, () => ({ editor, sync }));
    return null;
  }
  function current() {
    assert.ok(ref.current);
    return ref.current;
  }
  return {
    ...mounted, current,
    open: (pageId = page, canEdit = true, onConflict?: (by: string | null) => void, poll = 0) =>
      mounted.render(h(Notebook, { pageId, canEdit, onConflict, poll })),
    draw: (...ids: string[]) => act(async () => current().editor.commit(ink(...ids))),
    flush: (expected: boolean) => act(async () => { assert.equal(await current().sync.flush(), expected); }),
  };
}

test("a refused save stays dirty, revoking edit permission blocks writes and restoring it saves the same ink", async (context) => {
  const book = notebook(context, "access");
  await book.open();
  book.current().sync.prime("sheet", 4);
  await book.draw("mine");
  replies.push(async () => win.Response.json({ error: "Denied" }, { status: 403 }));
  await book.flush(false);
  assert.equal(book.current().sync.status, "error");
  assert.ok(book.current().sync.error);
  assert.equal(book.current().sync.known("sheet"), 4);
  await book.open("access", false);
  await book.flush(false);
  await book.tick(6000);
  assert.equal(calls.length, 1);
  const warn = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(warn);
  assert.ok(warn.defaultPrevented);
  await book.open();
  replies.push(async () => win.Response.json({ version: 5 }));
  await book.tick(1200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body, calls[0].body);
  assert.equal(book.current().sync.status, "saved");
  assert.equal(book.current().sync.error, "");
});

test("failed autosave retries once after five seconds and uses the latest conflict handler", async (context) => {
  const book = notebook(context, "retry");
  const notices: string[] = [];
  await book.open("retry", true, () => notices.push("old"));
  book.current().sync.prime("sheet", 1);
  await book.draw("mine");
  const response = Promise.withResolvers<BrowserResponse>();
  replies.push(async () => { throw null; }, () => response.promise);
  await book.tick(1200);
  assert.equal(book.current().sync.status, "error");
  assert.equal(book.current().sync.error, "Not saved");
  await book.tick(4999);
  assert.equal(calls.length, 1);
  await book.tick(1);
  await book.draw("mine", "new");
  await book.open("retry", true, (by) => notices.push(String(by)));
  await act(async () => response.resolve(win.Response.json({ version: 3, conflict: { by: "Anne" }, doc: ink("other", "mine") })));
  assert.deepEqual(notices, ["Anne"]);
  assert.deepEqual(book.current().editor.doc, ink("other", "mine", "new"));
  assert.equal(book.current().sync.status, "dirty");
  replies.push(async () => win.Response.json({ version: 4 }));
  await book.tick(1200);
  assert.equal(calls.length, 3);
  assert.equal(JSON.parse(calls[2].body).base, 3);
  assert.equal(book.current().sync.status, "saved");
});

test("leaving mid-save serializes newer strokes behind the server merge and reopening waits for both", async (context) => {
  const book = notebook(context, "leave");
  await book.open();
  book.current().sync.prime("sheet", 1);
  await book.draw("first");
  const first = Promise.withResolvers<BrowserResponse>();
  const second = Promise.withResolvers<BrowserResponse>();
  replies.push(() => first.promise, () => second.promise);
  await book.tick(1200);
  await book.draw("first", "last");
  await book.render(null);
  await book.open();
  book.current().sync.prime("sheet", 1);
  assert.equal(calls.length, 1);
  await act(async () => first.resolve(win.Response.json({ version: 3, doc: ink("remote", "first") })));
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(calls[1].body), { base: 3, doc: ink("remote", "first", "last"), knows: ["image"] });
  replies.push(async () => win.Response.json({ versions: { sheet: 4 } }), async () => win.Response.json({ version: 4, doc: ink("remote", "first", "last") }));
  await act(async () => second.resolve(win.Response.json({ version: 4 })));
  assert.deepEqual(book.current().editor.doc, ink("remote", "first", "last"));
  assert.equal(book.current().sync.known("sheet"), 4);
  await book.tick(12000);
  assert.equal(calls.length, 4);
});

test("leaving during a failed upload makes one final attempt with the last strokes and no detached timer", async (context) => {
  const book = notebook(context, "leaving");
  await book.open();
  book.current().sync.prime("sheet", 1);
  await book.draw("start");
  const late = Promise.withResolvers<BrowserResponse>();
  replies.push(() => late.promise, async () => win.Response.json({ version: 2 }));
  await book.tick(1200);
  await book.draw("start", "last");
  await book.render(null);
  await act(async () => late.reject(new TypeError("Offline")));
  await book.tick(15000);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(calls[1].body), { base: 1, doc: ink("start", "last"), knows: ["image"] });
});

test("a partial failure retries only the unsaved sheet after both requests settle", async (context) => {
  const book = notebook(context, "batch");
  await book.open();
  book.current().sync.prime("sheet", 1);
  book.current().sync.prime("other", 8);
  const doc = ink("first");
  doc.pages.other = [stroke("second")];
  await act(async () => book.current().editor.commit(doc));
  const late = Promise.withResolvers<BrowserResponse>();
  replies.push(async () => win.Response.json({}, { status: 503 }), () => late.promise);
  await book.tick(1200);
  assert.equal(calls.length, 2);
  assert.equal(book.current().sync.status, "saving");
  await act(async () => late.resolve(win.Response.json({ version: 9 })));
  assert.equal(book.current().sync.status, "error");
  assert.equal(book.current().sync.known("other"), 9);
  assert.equal(book.current().sync.known("sheet"), 1);
  replies.push(async () => win.Response.json({ version: 2 }));
  await book.tick(5000);
  assert.equal(book.current().sync.status, "saved");
  assert.deepEqual(calls.map((call) => call.url), ["/api/pages/batch/ink?surface=sheet", "/api/pages/batch/ink?surface=other", "/api/pages/batch/ink?surface=sheet"]);
});

test("a late read cannot replace a re-created surface or follow a different page", async (context) => {
  const book = notebook(context, "reads");
  await book.open("reads", true, undefined, 4000);
  book.current().sync.prime("sheet", 1);
  const read = Promise.withResolvers<BrowserResponse>();
  replies.push(async () => win.Response.json({ versions: { sheet: 3 } }), () => read.promise);
  await book.tick(4000);
  assert.equal(calls.length, 2);
  book.current().sync.forget("sheet");
  book.current().sync.prime("sheet", 1);
  await act(async () => read.resolve(win.Response.json({ version: 3, doc: ink("old") })));
  assert.equal(book.current().sync.known("sheet"), 1);
  assert.deepEqual(book.current().editor.doc, emptyInk());
  const late = Promise.withResolvers<BrowserResponse>();
  replies.push(() => late.promise);
  await book.tick(4000);
  assert.equal(calls.length, 3);
  await book.open("other");
  book.current().sync.prime("sheet", 1);
  await act(async () => late.resolve(win.Response.json({ version: 3, doc: ink("stale") })));
  assert.deepEqual(book.current().editor.doc, emptyInk());
  assert.equal(book.current().sync.known("sheet"), 1);
});

test("pagehide keeps pending notebook ink on device and cancels the debounce", async (context) => {
  const book = notebook(context, "offline");
  setPending(["offline"], []);
  await book.open();
  book.current().sync.prime("sheet", 0);
  await book.draw("local");
  await act(async () => { window.dispatchEvent(new Event("pagehide")); });
  assert.deepEqual(keptInk("offline"), ink("local").pages);
  assert.equal(book.current().sync.status, "saved");
  await book.tick(5000);
  assert.deepEqual(calls, []);
});

test("late presenter polls stop at page changes, failures retry and disabling clears the list", async (context) => {
  const mounted = mount(context);
  const ref = createRef<ReturnType<typeof useNotebookLive>>();
  function Reader({ page, enabled = true }: { page: string; enabled?: boolean }) {
    const live = useNotebookLive(page, enabled);
    useImperativeHandle(ref, () => live);
    return null;
  }
  await mounted.render(h(Reader, { page: "old" }));
  const points: string[] = [];
  const stop = ref.current?.onPoint((p) => points.push(p.sheet));
  const late = Promise.withResolvers<BrowserResponse>();
  replies.push(() => late.promise);
  await mounted.tick(1500);
  await mounted.render(h(Reader, { page: "new" }));
  const cursor = { userId: "one", name: "Anne", x: 1, y: 2, present: 4 };
  await act(async () => late.resolve(win.Response.json([{ ...cursor, sheet: "old" }])));
  assert.deepEqual(points, []);
  replies.push(async () => win.Response.json({}, { status: 503 }), async () => win.Response.json([{ ...cursor, sheet: "new" }]));
  await mounted.tick(1500);
  await mounted.tick(1500);
  assert.deepEqual(points, ["new"]);
  assert.equal(ref.current?.presenters[0]?.sheet, "new");
  stop?.();
  await mounted.render(h(Reader, { page: "new", enabled: false }));
  await mounted.tick(3000);
  assert.deepEqual(ref.current?.presenters, []);
  assert.deepEqual(calls.map((call) => call.url), ["/api/whiteboards/old/cursors", "/api/whiteboards/new/cursors", "/api/whiteboards/new/cursors"]);
});

test("presenter posts the latest point, leaves the old page and cancels queued movement on close", async (context) => {
  const mounted = mount(context);
  const ref = createRef<ReturnType<typeof usePresenting>>();
  function Speaker({ page }: { page: string }) {
    const live = usePresenting(page, { sheet: "sheet", since: 7 });
    useImperativeHandle(ref, () => live);
    return null;
  }
  replies.push(async () => win.Response.json({}, { status: 403 }), ...Array.from({ length: 3 }, () => async () => win.Response.json({})));
  await mounted.render(h(Speaker, { page: "a" }));
  ref.current?.move({ x: 1, y: 2 });
  ref.current?.move({ x: 2.7, y: 4, laser: true });
  await mounted.tick(66);
  assert.deepEqual(JSON.parse(calls[0].body), { x: 3, y: 4, laser: true, sheet: "sheet", present: 7 });
  await mounted.render(h(Speaker, { page: "b" }));
  await mounted.tick(66);
  ref.current?.move({ x: 4, y: 5 });
  await mounted.render(null);
  await mounted.tick(8000);
  assert.deepEqual(calls.map((call) => call.url), ["/api/whiteboards/a/cursor", "/api/whiteboards/a/cursor", "/api/whiteboards/b/cursor", "/api/whiteboards/b/cursor"]);
  assert.equal(calls[1].body, "null");
  assert.equal(JSON.parse(calls[2].body).x, -1);
  assert.equal(calls[3].body, "null");
});
