import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { InlineThread } from "../modules/document-model/inline-comment-types";

test("the comment hub keeps the newest thread list when an older refresh answers last", async (t) => {
  const answers = [0, 1, 2, 3, 4, 5, 6].map(() => Promise.withResolvers<BrowserResponse>());
  const requests: string[] = [];
  const commands: string[] = [];
  const win = new Window({
    url: "https://flowplan.test/",
    settings: { fetch: { interceptor: {
      async beforeAsyncRequest({ request }) {
        const url = new URL(request.url);
        assert.equal(`${url.pathname}${url.search}`, "/api/threads?page=p");
        const answer = answers[requests.length];
        requests.push(url.pathname);
        assert.ok(answer);
        return answer.promise;
      },
    } } },
  });
  const globals = {
    window: win, document: win.document, location: win.location, navigator: win.navigator, fetch: win.fetch.bind(win),
    localStorage: win.localStorage, sessionStorage: win.sessionStorage,
    Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, Event: win.Event, CustomEvent: win.CustomEvent,
    MutationObserver: win.MutationObserver, getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    IS_REACT_ACT_ENVIRONMENT: true,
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
  const { CommentHub } = await import("../modules/comments/ui/comment-hub");
  const { THREADS_EVENT, threadsKey } = await import("../modules/editor-kit/live-state");
  const position = { tname: "default" as const };
  const thread = (resolved: number): InlineThread[] => [{
    id: "th", page_id: "p", row_id: null, author_id: "u", resolved, color: null, version: resolved + 1,
    anchor: { generation: "g", positions: { anchor: position, head: position }, quote: "Zahl" },
    created_at: "2026-12-15T10:00:00Z", messages: [], messageCount: 1, complete: false, canResolve: true,
  }];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const passages = () => host.querySelectorAll("[role=group] button")[2]?.textContent ?? "";
  try {
    await act(async () => root.render(h(CommentHub, {
      pageId: "p", comments: [], textComments: true, canResolve: true, userId: "u", time: (value: string) => value,
      act: async ({ action }) => {
        commands.push(String(action));
        return { ok: true };
      },
    })));
    await act(async () => answers[0].resolve(win.Response.json(thread(0))));
    assert.match(passages(), /[(（]1[)）]/);
    await act(async () => window.dispatchEvent(new CustomEvent(THREADS_EVENT, { detail: threadsKey("p") })));
    const resolve = [...host.querySelectorAll<HTMLButtonElement>("button.text-button")].at(-1);
    assert.ok(resolve);
    await act(async () => resolve.click());
    assert.deepEqual(commands, ["thread.resolve"]);
    assert.equal(requests.length, 3);
    await act(async () => answers[2].resolve(win.Response.json(thread(1))));
    assert.match(passages(), /[(（]0[)）]/);
    await act(async () => answers[1].resolve(win.Response.json(thread(0))));
    assert.match(passages(), /[(（]0[)）]/);
    assert.equal(host.querySelector("[role=alert]"), null);
    const refresh = () => act(async () => window.dispatchEvent(new CustomEvent(THREADS_EVENT, { detail: threadsKey("p") })));
    await refresh();
    await refresh();
    assert.equal(requests.length, 5);
    await act(async () => answers[3].resolve(win.Response.json(thread(0))));
    assert.match(passages(), /[(（]1[)）]/);
    await act(async () => answers[4].resolve(win.Response.json(thread(1))));
    assert.match(passages(), /[(（]0[)）]/);
    await refresh();
    await refresh();
    await act(async () => answers[6].resolve(win.Response.json(thread(0))));
    assert.match(passages(), /[(（]1[)）]/);
    await act(async () => answers[5].resolve(win.Response.json({ error: "Conflict" }, { status: 409 })));
    assert.match(passages(), /[(（]1[)）]/);
    assert.equal(host.querySelector("[role=alert]"), null);
  } finally {
    await act(async () => root.unmount());
  }
});
