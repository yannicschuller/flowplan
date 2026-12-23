import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
const calls: string[] = [];
const errors: string[] = [];
const replies: Array<() => Promise<BrowserResponse>> = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const url = new URL(request.url);
      calls.push(request.method === "POST" ? JSON.parse(await request.text()).action ?? url.pathname : url.pathname + url.search);
      const reply = replies.shift();
      assert.ok(reply, calls.join(", "));
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  CSS: win.CSS, navigator: win.navigator, window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win),
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
  NodeFilter: win.NodeFilter, HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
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

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { CustomPaperSection, useNotebookLibrary } = await import("../modules/notebooks/ui/custom-paper");
const { DEFAULT_PAPER } = await import("../modules/shared/notebook-paper");

const template = { id: "one", name: "First", kind: "image", url: "/first", width: 10, height: 10, canEdit: true };
function renderPaper(pageId: string) {
  return h(LocaleProvider, { locale: "en", children: h(CustomPaperSection, {
    pageId, draft: { ...DEFAULT_PAPER, image: { template: template.id, fit: "stretch" } }, onChoose: () => assert.fail("unexpected selection"), onError: (message) => errors.push(message),
  }) });
}
function element(selector: string) {
  const match = document.querySelector<HTMLElement>(selector);
  assert.ok(match, selector);
  return match;
}
test("template rename submits once on Enter and blur, keeps the draft on private failure and retries", async (context) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  context.after(async () => { await act(async () => root.unmount()); });
  replies.push(async () => win.Response.json({ templates: [template] }));
  await act(async () => root.render(renderPaper("a")));
  await act(async () => {
    element('[aria-label="Rename First"]').dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  const input = element('[aria-label="Template name"]');
  assert.ok(input instanceof HTMLInputElement);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Second");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const failure = Promise.withResolvers<BrowserResponse>();
  replies.push(() => failure.promise);
  const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await act(async () => {
    enter();
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  assert.deepEqual(calls, ["notebook.templates", "notebook.template.update"]);
  await act(async () => failure.resolve(win.Response.json({ error: "private" }, { status: 400 })));
  assert.deepEqual(errors, ["Request failed"]);
  assert.equal(input.isConnected, true);
  assert.equal(input.value, "Second");
  replies.push(async () => win.Response.json({}));
  await act(async () => { enter(); });
  assert.ok(element('[aria-label="Rename Second"]'));
  assert.equal(calls.length, 3);
});

test("a late list from a previous page cannot replace the current templates", async (context) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  context.after(async () => { await act(async () => root.unmount()); });
  const old = Promise.withResolvers<BrowserResponse>();
  replies.push(() => old.promise, async () => win.Response.json({ templates: [template] }));
  await act(async () => root.render(renderPaper("old")));
  await act(async () => root.render(renderPaper("new")));
  await act(async () => old.resolve(win.Response.json({ templates: [] })));
  assert.ok(element('[aria-label="Rename First"]'));
});

test("sticker actions start synchronously, reject duplicate gestures, and ignore errors after unmount", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const pending = Promise.withResolvers<void>();
  const failures: string[] = [];
  let starts = 0;
  function Panel() {
    const { run } = useNotebookLibrary("page", false, async () => [template], (message) => failures.push(message));
    return h("button", { onClick: () => run(async () => {
      starts++;
      await pending.promise;
    }) }, "Save");
  }
  await act(async () => root.render(h(Panel)));
  await act(async () => {
    element("button").click();
    element("button").click();
    assert.equal(starts, 1);
  });
  await act(async () => root.unmount());
  await act(async () => pending.reject(new Error("private")));
  assert.deepEqual(failures, []);
});

test("Escape discards a rename without submitting", async (context) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  context.after(async () => { await act(async () => root.unmount()); });
  replies.push(async () => win.Response.json({ templates: [template] }));
  const before = calls.length;
  await act(async () => root.render(renderPaper("cancel")));
  await act(async () => element('[aria-label="Rename First"]').click());
  const input = element('[aria-label="Template name"]');
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  assert.equal(input.isConnected, false);
  assert.deepEqual(calls.slice(before), ["notebook.templates"]);
});

test("a deleted entry stays removed when an older list resolves before React commits the refresh", async (context) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  context.after(async () => { await act(async () => root.unmount()); });
  const stale = Promise.withResolvers<typeof template[]>();
  const fresh = Promise.withResolvers<typeof template[]>();
  const requests = [Promise.resolve([template]), stale.promise, fresh.promise];
  const list = () => requests.shift() ?? Promise.resolve([]);
  function Library() {
    const { entries, refresh, removeEntry } = useNotebookLibrary("page", true, list, assert.fail);
    return h("button", { onClick: () => requests.length === 2 ? refresh() : Promise.resolve().then(() => removeEntry(template.id)) }, entries?.[0]?.name ?? "empty");
  }
  await act(async () => root.render(h(Library)));
  const button = element("button");
  assert.equal(button.textContent, "First");
  await act(async () => button.click());
  await act(async () => {
    button.click();
    await Promise.resolve();
    stale.resolve([template]);
    await stale.promise;
  });
  assert.equal(button.textContent, "empty");
  await act(async () => fresh.resolve([]));
});

test("a pending action reports failure to the latest committed callback", async (context) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  context.after(async () => { await act(async () => root.unmount()); });
  const pending = Promise.withResolvers<void>();
  const failures: string[] = [];
  function Library({ label }: { label: string }) {
    const { run } = useNotebookLibrary("page", false, async () => [], (message) => failures.push(label + message));
    return h("button", { onClick: () => run(() => pending.promise) });
  }
  await act(async () => root.render(h(Library, { label: "old " })));
  await act(async () => element("button").click());
  await act(async () => root.render(h(Library, { label: "new " })));
  await act(async () => pending.reject(new Error("private")));
  assert.deepEqual(failures, ["new Request failed"]);
});

test("a pending sticker follows its original sheet across scrolling but never restores a deleted sheet", async (context) => {
  const { StickerPanel } = await import("../modules/notebooks/ui/sticker-panel");
  const { useInkEditor } = await import("../modules/notebooks/ui/ink/use-ink-editor");
  const { useNotebookInsert } = await import("../modules/notebooks/ui/use-notebook-insert");
  const { emptyInk } = await import("../modules/shared/ink/model");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  context.after(async () => { await act(async () => root.unmount()); });
  let active = "first";
  const current = () => active;
  const placed: string[] = [];
  function Panel({ pageId }: { pageId: string }) {
    const editor = useInkEditor(emptyInk());
    const insert = useNotebookInsert({ pageId, editor, current, canEdit: true, sizeOf: () => undefined, onBusy: () => {}, onError: assert.fail });
    return h(StickerPanel, {
      open: true, pageId, editor: { ...editor, change: (sheet) => { placed.push(sheet); } },
      insert: { ...insert, place: (sheet) => { placed.push(sheet); return true; } },
      current, onClose: () => {}, onError: assert.fail,
    });
  }
  const render = (pageId: string) => h(LocaleProvider, { locale: "en", children: h(Panel, { pageId }) });
  const sheet = document.body.appendChild(document.createElement("section"));
  sheet.className = "notebook-sheet";
  sheet.dataset.sheet = "first";
  context.after(() => sheet.remove());
  replies.push(async () => win.Response.json({ stickers: [template] }));
  await act(async () => root.render(render("a")));
  await act(async () => element('[role="tab"]:last-child').click());
  for (const scenario of ["scroll", "delete", "navigate"]) {
    active = "first";
    document.body.appendChild(sheet);
    const pending = Promise.withResolvers<BrowserResponse>();
    replies.push(() => pending.promise);
    await act(async () => element('[aria-label="First"]').click());
    active = "second";
    if (scenario === "delete") sheet.remove();
    if (scenario === "navigate") await act(async () => root.render(render("b")));
    await act(async () => pending.resolve(win.Response.json({ kind: "ink", items: [], width: 10, height: 10 })));
    assert.deepEqual(placed, ["first"], scenario);
  }
});
