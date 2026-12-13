import assert from "node:assert/strict";
import test, { after, type TestContext } from "node:test";
import { registerHooks } from "node:module";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { Page, View, Database } from "../modules/shared/types";
import { suggestStudySettings } from "../modules/shared/study-schema";
import { defaultParams } from "../modules/study/fsrs";
import type { FocusBackend, Ready } from "../modules/study/ui/focus-core";

const requests: { url: URL; respond: (overview: Ready) => void }[] = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    beforeAsyncRequest: ({ request, window }) => new Promise<BrowserResponse>((resolve) => {
      requests.push({ url: new URL(request.url), respond: (overview) => resolve(window.Response.json(overview)) });
    }),
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage, fetch: win.fetch.bind(win),
  HTMLButtonElement: win.HTMLButtonElement, NodeFilter: win.NodeFilter, ShadowRoot: win.ShadowRoot, CSS: win.CSS,
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, Element: win.Element, Node: win.Node,
  DOMParser: win.DOMParser, MutationObserver: win.MutationObserver, CustomEvent: win.CustomEvent, Event: win.Event,
  ResizeObserver: win.ResizeObserver, getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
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
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { FocusSession } = await import("../modules/study/ui/focus-core");
const { default: DatabaseStudy } = await import("../modules/study/ui/database-study");
const { defaultScheduler, notifyManager } = await import("@tanstack/react-query");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
styles.deregister();

function mount(t: TestContext) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  });
  const click = async (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    assert.ok(button, selector);
    await act(async () => button.click());
  };
  return { root, click };
}

test("rerendering a study session keeps the revealed card and grades it once with the current backend", async (t) => {
  const { root, click } = mount(t);
  const deck = readyDeck();
  let loads = 0;
  const grades: string[] = [];
  const render = async (revision: number) => {
    const backend: FocusBackend = {
      load: async () => {
        loads++;
        return deck;
      },
      rate: async ({ card, rating }) => {
        grades.push(`${revision}:${card.rowId}:${rating}`);
        return { deck: null };
      },
      undo: async ({ card }) => ({ card, deck: null }),
    };
    await act(async () => root.render(h(FocusSession, { backend, pageId: deck.pageId, title: deck.title, onClose: () => {} })));
  };
  await render(1);
  await click(".study-reveal");
  await render(2);
  assert.equal(document.querySelector(".study-back")?.textContent, "ONE");
  await click(".rating-3");
  assert.deepEqual(grades, ["2:one:3"]);
  assert.equal(document.querySelector(".study-front")?.textContent, "two");
  assert.equal(loads, 1);
});

function readyDeck(): Ready {
  const now = Date.now();
  const counts = { new: 2, learning: 0, review: 0 };
  return {
    configured: true, pageId: "deck", title: "Study", zone: "UTC", dayStart: 4, day: "2026-12-31", dayEnd: now + 3600000, now,
    blocked: null, params: defaultParams, limits: { new: 20, review: 200 }, total: 2, counts, states: counts, nextDue: null,
    prefs: { newPerDay: null, reviewsPerDay: null, retention: null, moreToday: { new: 0, review: 0 } },
    deckDefaults: { newPerDay: 20, reviewsPerDay: 200, retention: 0.9 }, done: { new: 0, review: 0, all: 0 },
    cards: ["one", "two"].map((word) => ({
      rowId: word, sub: "", kind: "basic", memory: null, front: { text: word }, back: { text: word.toUpperCase() },
    })),
  };
}

test("a stale study overview cannot replace a filtered deck, and reopening preferences discards edits", async (t) => {
  const { root, click } = mount(t);
  notifyManager.setScheduler(queueMicrotask);
  t.after(() => notifyManager.setScheduler(defaultScheduler));
  const page: Page = {
    id: "deck", workspace_id: "work", space_id: "space", parent_id: null, title: "Study", icon: "", cover: "", kind: "database",
    position: 0, deleted_at: null, created_by: "member", updated_at: "", locked: 0, public_token: null, full_width: 0, font: "",
  };
  const fields: Database["fields"] = [{ id: "front", type: "text", name: "Front" }, { id: "back", type: "text", name: "Back" }];
  const render = async (filters: View["filters"]) => {
    const view: View = { id: "view", name: "Cards", type: "study", filters, sorts: [] };
    const database: Database = { page_id: page.id, fields, views: [view], version: 1, settings: { study: suggestStudySettings(fields) } };
    const children = h(LocaleProvider, {
      locale: "en",
      children: h(DatabaseStudy, { page, database, view, rows: [], editable: true, act: async () => true }),
    });
    await act(async () => root.render(h(QueryBoundary, { accountId: "member", children })));
    const request = requests.shift();
    assert.ok(request);
    assert.equal(request.url.pathname, "/api/pages/deck/study");
    assert.equal(request.url.searchParams.get("view"), view.id);
    return request;
  };
  const old = await render([]);
  const fresh = await render([{ field: "front", op: "eq", value: "one" }]);
  const deck = readyDeck();
  await act(async () => fresh.respond({ ...deck, counts: { ...deck.counts, new: 1 }, prefs: { ...deck.prefs, newPerDay: 12 } }));
  await act(async () => old.respond(deck));
  assert.equal(document.querySelector(".study-count.new strong")?.textContent, "1");
  const openPreferences = async () => {
    const button = [...document.querySelectorAll("button")].find((item) => item.textContent.includes("My settings"));
    assert.ok(button);
    await act(async () => button.click());
    const field = document.querySelector<HTMLInputElement>('.modal input[type="number"]');
    assert.ok(field);
    return field;
  };
  const limit = await openPreferences();
  assert.equal(limit.value, "12");
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")?.set?.call(limit, "33");
    limit.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(limit.value, "33");
  await click('.modal button[aria-label="Close"]');
  assert.equal((await openPreferences()).value, "12");
});
