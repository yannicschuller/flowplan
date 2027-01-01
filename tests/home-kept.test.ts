// Coming back to the start page shows what its widgets showed last at once,
// and the fresh data takes its place quietly – never anything from a journal,
// from behind a protection, or that this person may no longer see.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import { createSwrCache } from "../lib/swr-cache";
import { forgetHome, homeRequest, keepHome, keptHome } from "../lib/home-kept";

registerHooks({
  resolve: (name, context, next) =>
    name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true } : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [list, safe, below, diary, day] = [1, 2, 3, 4, 5].map(uuid);
const pages = [
  { id: list, parent_id: null, kind: "database" },
  { id: safe, parent_id: null, kind: "document", protected_at: "2026-01-01" },
  { id: below, parent_id: safe, kind: "database" },
  { id: diary, parent_id: null, kind: "journal" },
  { id: day, parent_id: diary, kind: "document", journal_date: "2026-01-02" },
];
const place = { workspaceId: "w", today: "2026-01-02", zone: "Europe/Berlin" };
const widget = (id: string, kind: string, config: object = {}) => ({ id, kind, config });
const result = (id: string, kind: string, data: object = {}) => ({ id, kind, ok: true, data });
const cacheOf = () => {
  const cache = createSwrCache();
  cache.scope("u");
  return cache;
};

test("kept per workspace, day and the widget's settings; failures and journals are not", () => {
  const cache = cacheOf();
  const widgets = [widget("a", "tasks"), widget("b", "stats"), widget("c", "journal"), widget("d", "pinned", { pageId: list })];
  keepHome(cache, homeRequest(), place, widgets, [result("a", "tasks", { items: [{ pageId: list }] }), { id: "b", kind: "stats", ok: false }, result("c", "journal"), result("d", "pinned")], pages);
  assert.deepEqual(Object.keys(keptHome(cache, place, widgets, pages)), ["a", "d"]);
  assert.deepEqual(keptHome(cache, { ...place, today: "2026-01-03" }, widgets, pages), {});
  assert.deepEqual(keptHome(cache, { ...place, workspaceId: "w2" }, widgets, pages), {});
  assert.deepEqual(Object.keys(keptHome(cache, place, [widgets[0], widget("d", "pinned", { pageId: list, preview: true })], pages)), ["a"]);
  // Only in this tab's memory, and gone with the sign-out.
  assert.equal(cache.get("home:w")?.persist, false);
  cache.clear();
  assert.deepEqual(keptHome(cache, place, widgets, pages), {});
});

test("nothing that names a journal, its days or a protected page and what is below it", () => {
  for (const id of [safe, below, diary, day]) {
    const cache = cacheOf();
    const widgets = [widget("a", "tasks"), widget("b", "calendar"), widget("c", "counter", { pageId: id })];
    keepHome(cache, homeRequest(), place, widgets, [result("a", "tasks", { items: [{ pageId: list }, { pageId: id, text: "Geheim" }] }), result("b", "calendar", { items: [{ url: `/#page=${id}&row=${uuid(9)}` }] }), result("c", "counter", { value: 3 })], pages);
    assert.deepEqual(keptHome(cache, place, widgets, pages), {}, id);
    // Not only left out when shown: it is never in the memory.
    assert.deepEqual(cache.get<{ results: object }>("home:w")?.value.results, {}, id);
  }
});

test("nothing of a page that is not in this workspace's tree, such as a timer running in another one", () => {
  const cache = cacheOf();
  const widgets = [widget("a", "focus"), widget("b", "calendar", { sources: [{ pageId: uuid(8) }] })];
  // A subscribed calendar is no page: the widget's settings name it, its entries do not.
  keepHome(cache, homeRequest(), place, widgets, [result("a", "focus", { timer: { pageId: uuid(7), title: "Anderswo" } }), result("b", "calendar", { items: [{ title: "Termin", external: { calendar: uuid(8) } }] })], pages);
  assert.deepEqual(Object.keys(keptHome(cache, place, widgets, pages)), ["b"]);
});

test("a page that is gone, closed or protected since takes its widget's copy along", () => {
  const cache = cacheOf();
  const widgets = [widget("a", "pinned", { pageId: list })];
  keepHome(cache, homeRequest(), place, widgets, [result("a", "pinned")], pages);
  assert.deepEqual(keptHome(cache, place, widgets, pages.slice(1)), {});
  assert.deepEqual(keptHome(cache, place, widgets, [{ ...pages[0], protected_at: "2026-01-02" }]), {});
  // In the trash it is still among the workspace's pages.
  assert.deepEqual(keptHome(cache, place, widgets, [{ ...pages[0], deleted_at: "2026-01-02 10:00:00" }]), {});
  assert.deepEqual(Object.keys(keptHome(cache, place, widgets, pages)), ["a"]);
});

test("an older answer and one from before a change made here are not kept", () => {
  const cache = cacheOf();
  const widgets = [widget("a", "tasks")];
  const shown = () => (keptHome(cache, place, widgets, pages).a as unknown as { data: { n: number } } | undefined)?.data.n;
  const [first, second] = [homeRequest(), homeRequest()];
  keepHome(cache, second, place, widgets, [result("a", "tasks", { n: 2 })], pages);
  keepHome(cache, first, place, widgets, [result("a", "tasks", { n: 1 })], pages);
  assert.equal(shown(), 2);
  const before = homeRequest();
  forgetHome(cache, "w");
  keepHome(cache, before, place, widgets, [result("a", "tasks", { n: 3 })], pages);
  assert.equal(shown(), undefined);
  keepHome(cache, homeRequest(), place, widgets, [result("a", "tasks", { n: 4 })], pages);
  assert.equal(shown(), 4);
});

test("the start page itself: a placeholder the first time, the last answer the next", async (t) => {
  const win = new Window({ url: "https://flowplan.test/" });
  const g = globalThis as Record<string, unknown>;
  for (const key of ["document", "location", "history", "localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver"]) g[key] = (win as unknown as Record<string, unknown>)[key];
  Object.assign(g, {
    window: win,
    getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
    cancelAnimationFrame: (handle: NodeJS.Timeout) => clearTimeout(handle),
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  (win as unknown as { matchMedia: unknown }).matchMedia = (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} });
  let overdue = 3;
  let answer: (() => void) | null = null;
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    const { widgets } = JSON.parse(String(init.body)) as { widgets: { id: string; kind: string }[] };
    await new Promise<void>((done) => (answer = done));
    return Response.json({ widgets: widgets.map((w) => result(w.id, w.kind, { pagesEdited: 1, pagesEditedByMe: 1, recordsDone: 0, openTasks: 41 + overdue, overdueTasks: 0, hours: 0, seconds: 0 })) });
  }) as typeof fetch;
  const React = await import("react");
  const { act, createElement: h } = React;
  const { createRoot } = await import("react-dom/client");
  const { appCache } = await import("../lib/swr-cache");
  const { default: HomeScreen } = await import("../components/home/home");
  appCache().scope("u");
  const layout = { version: 1, appearance: { background: "none", density: "normal", width: "normal", header: { type: "none" }, icon: "" }, widgets: [{ id: "numbers", kind: "stats", size: "m", config: {} }] };
  const props = {
    boot: { workspace: { id: "w" }, user: { id: "u", isAdmin: false }, pages, spaces: [], home: { layout }, recentVisits: [] },
    pages,
    clock: Date.UTC(2026, 0, 2, 12),
    canCreate: true,
    customize: 0,
    ...Object.fromEntries(["openPage", "addPage", "openCapture", "go", "mutate", "notify", "notifyError", "onHome"].map((name) => [name, () => {}])),
  };
  const settle = () => act(async () => new Promise<void>((done) => setTimeout(done, 20)));
  const open = async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const close = () => act(async () => root.unmount());
    // Its timers would keep a failed test running.
    t.after(close);
    await act(async () => root.render(h(HomeScreen, props as never)));
    await settle();
    return { text: () => host.textContent || "", waits: () => !!host.querySelector(".skeleton-widget"), close };
  };
  const first = await open();
  assert.ok(first.waits());
  await act(async () => answer!());
  await settle();
  assert.ok(!first.waits() && first.text().includes("44"), first.text());
  await first.close();
  // Back again, the server has not answered yet.
  overdue = 4;
  const again = await open();
  assert.ok(!again.waits() && again.text().includes("44"), again.text());
  await act(async () => answer!());
  await settle();
  assert.ok(again.text().includes("45"), again.text());
  await again.close();
});
