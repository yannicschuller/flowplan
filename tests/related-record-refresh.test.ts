import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";

test("a related record closed during reload refreshes its last committed parent once", async (t) => {
  const save = Promise.withResolvers<BrowserResponse>();
  const reload = Promise.withResolvers<BrowserResponse>();
  const requests: string[] = [];
  const record = { page: { id: "db" }, database: {}, role: "editor", rows: [{ id: "r" }] };
  const win = new Window({
    url: "https://flowplan.test/",
    settings: { fetch: { interceptor: {
      async beforeAsyncRequest({ request, window }) {
        const route = new URL(request.url).pathname;
        requests.push(route);
        if (route === "/api/command") return save.promise;
        assert.equal(route, "/api/pages/db");
        return requests.length === 1 ? window.Response.json(record) : reload.promise;
      },
    } } },
  });
  const globals = {
    window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win),
    localStorage: win.localStorage, sessionStorage: win.sessionStorage,
    Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
    NodeFilter: win.NodeFilter, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
    Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent,
    KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent, DOMRect: win.DOMRect,
    MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
    getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
    flowplanHostSlots: {},
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const hooks = registerHooks({
    load(url, context, next) {
      return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
    },
  });
  t.after(async () => {
    hooks.deregister();
    await win.happyDOM.close();
    for (const key of Object.keys(globals)) {
      if (Object.hasOwn(previous, key)) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  await import("../modules/app-shell/ui/host-registration");
  const { registerHosts } = await import("../modules/ui/host-slots");
  const { RelatedRecord } = await import("../modules/databases/ui/related-record");
  const writes: Promise<unknown>[] = [];
  registerHosts({
    editor: () => import("../modules/screens/ui/editor"),
    databaseView: async () => ({
      CellInput: () => assert.fail("unexpected cell"),
      loadSheetDatabaseUpload: () => assert.fail("unexpected upload"),
      default({ mutate }) {
        return h("button", {
          type: "button",
          onClick: () => { writes.push(mutate({ action: "row.update", rowId: "r" })); },
        }, "Save");
      },
    }),
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const delivered: string[] = [];
  const show = (parent: string) => act(async () => root.render(h(RelatedRecord, {
    target: { pageId: "db", rowId: "r" }, userId: "user", members: [], pages: [],
    onClose: assert.fail, onOpenInDatabase: () => assert.fail("unexpected navigation"), onError: assert.fail,
    onChanged: async () => { delivered.push(parent); },
  })));
  try {
    await show("A");
    const button = host.querySelector("button");
    assert.ok(button);
    await act(async () => button.click());
    assert.deepEqual(requests, ["/api/pages/db", "/api/command"]);
    await show("B");
    await act(async () => save.resolve(win.Response.json({ saved: true })));
    assert.deepEqual(requests, ["/api/pages/db", "/api/command", "/api/pages/db"]);
    await act(async () => root.render(null));
    assert.deepEqual(delivered, []);
    reload.resolve(win.Response.json(record));
    assert.deepEqual(await Promise.all(writes), [{ saved: true }]);
    assert.deepEqual(delivered, ["B"]);
  } finally {
    await act(async () => root.unmount());
  }
});
