import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import { emptyInk } from "../modules/shared/ink/model";
import { DEFAULT_PAPER } from "../modules/shared/notebook-paper";
import { addChunk, pendingSessions, removeSession } from "../modules/notebooks/ui/audio-store";

test("switching notebook accounts during a recording resume keeps the old audio on device", async (context) => {
  const session = await addChunk({
    id: "resume", pageId: "page", userId: "owner", mime: "audio/webm", name: "Private",
    startedAt: 1, updatedAt: 1, bytes: 0, chunks: 0, durationMs: 1000, state: "stopped",
  }, new Blob(["audio"]));
  context.after(() => removeSession(session.id));
  const pending = Promise.withResolvers<BrowserResponse>();
  const reads: string[] = [];
  const writes: string[] = [];
  const win = new Window({
    url: "https://flowplan.test/",
    settings: { fetch: { interceptor: {
      async beforeAsyncRequest({ request }) {
        if (request.method !== "GET") {
          writes.push(request.url);
          return win.Response.json({ error: "Upload refused" }, { status: 403 });
        }
        const { search, pathname } = new URL(request.url);
        if (search === "?upload=resume") {
          reads.push(pathname);
          return pending.promise;
        }
        if (pathname.endsWith("/recordings")) return win.Response.json({ canEdit: true, room: null, recordings: [], chunkBytes: 4096 });
        return win.Response.json([]);
      },
    } } },
  });
  win.document.documentElement.lang = "en";
  const browser = {
    window: win, document: win.document, navigator: win.navigator, location: win.location, fetch: win.fetch.bind(win),
    localStorage: win.localStorage, sessionStorage: win.sessionStorage, HTMLElement: win.HTMLElement,
    Node: win.Node, Element: win.Element, ResizeObserver: win.ResizeObserver, MutationObserver: win.MutationObserver,
    getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
  };
  const restore = Object.entries(browser).map(([name, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    return () => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    };
  });
  const hooks = registerHooks({
    load(url, options, next) {
      return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, options);
    },
  });
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: NotebookView } = await import("../modules/notebooks/ui/notebook-view");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  context.after(async () => {
    await act(async () => root.unmount());
    hooks.deregister();
    restore.forEach((reset) => reset());
    await win.happyDOM.close();
  });
  const render = (userId: string) => act(async () => root.render(createElement(NotebookView, {
    pageId: "page", userId, editable: true, title: "Book", onError: assert.fail,
    notebook: {
      paper: DEFAULT_PAPER, canEdit: true,
      sheets: [{ id: userId, position: 0, paper: {}, background: null, ink: emptyInk(), version: 0 }],
    },
  })));
  await render("owner");
  const resume = host.querySelector<HTMLButtonElement>(".notebook-audio-bar .primary");
  assert.ok(resume);
  await act(async () => resume.click());
  assert.deepEqual(reads, ["/api/pages/page/recordings"]);
  await render("other");
  await act(async () => pending.resolve(win.Response.json({ size: 0, finished: false })));
  assert.deepEqual(writes, []);
  assert.deepEqual(await pendingSessions("owner", "page"), [session]);
  assert.equal(host.querySelector(".notebook-audio-bar"), null);
  assert.deepEqual(Array.from(host.querySelectorAll(".notebook-sheet"), (sheet) => sheet.getAttribute("data-sheet")), ["other"]);
});
