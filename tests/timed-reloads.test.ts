// What a frame beside the main one and an open record ask for while nothing
// changes: a request with the tag of the last answer, whose empty 304 draws
// nothing – and only now and then while the live signal is there.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

// The editor is not what is tested: a stand-in that notes what it gets.
registerHooks({
  resolve: (name, context, next) =>
    name === "./editor"
      ? { url: "data:text/javascript,export default function Editor(props) { globalThis.editorProps = props; return null; }", shortCircuit: true }
      : name === "next/error"
        ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true }
        : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "history", "localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "FocusEvent", "MutationObserver"]) g[key] = (win as unknown as Record<string, unknown>)[key];
Object.assign(g, { window: win, getComputedStyle: win.getComputedStyle.bind(win), IS_REACT_ACT_ENVIRONMENT: true });
// The test's clock counts for the window's timers too.
Object.assign(win, { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: NodeJS.Timeout) => clearTimeout(id) });
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, userAgent: "" }, configurable: true });
(win as unknown as { matchMedia: unknown }).matchMedia = (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} });

// The server: the answer's tag is its content, as lib/etag.ts makes it.
type Asked = { url: string; tag: string | null; status: number; visit: boolean };
const asked: Asked[] = [];
const PROXY = Symbol();
let answerOf: (url: URL) => unknown = () => ({});
// Held until released, to let answers overtake each other.
let hold: ((answer: () => void) => void) | null = null;
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  const answer = answerOf(new URL(input, "https://flowplan.test"));
  if (hold) await new Promise<void>((done) => hold!(done));
  // Something in front of the server answers while it restarts.
  if (answer === PROXY) return new Response("404 page not found", { status: 404 });
  const status = answer instanceof Error ? 404 : 200;
  const body = JSON.stringify(answer instanceof Error ? { error: answer.message } : answer);
  const tag = `"${body}"`;
  const same = status === 200 && headers.get("If-None-Match") === tag;
  asked.push({ url: input, tag: headers.get("If-None-Match"), status: same ? 304 : status, visit: headers.get("X-Flowplan-Visit") === "1" });
  return same ? new Response(null, { status: 304 }) : new Response(body, { status, headers: { "Content-Type": "application/json", ...(status === 200 ? { ETag: tag } : {}) } });
}) as typeof fetch;

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { appCache, pageKey, rowKey } = await import("../lib/swr-cache");
const { setLiveState } = await import("../lib/live-state");
const { usePanePage, watchedPages } = await import("../components/pane-page");
const { default: RowDocument } = await import("../components/row-document");

const settle = () => act(async () => new Promise<void>((done) => setImmediate(() => setImmediate(() => setImmediate(done)))));
async function show(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await settle();
  return {
    render: async (next: React.ReactElement) => {
      await act(async () => root.render(next));
      await settle();
    },
    close: () => act(async () => root.unmount()),
  };
}
const clock = (t: TestContext) => t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 1_800_000_000_000 });
const pass = async (t: TestContext, ms: number) => {
  for (let left = ms; left > 0; left -= 1000) await act(async () => t.mock.timers.tick(Math.min(1000, left)));
  await settle();
};
const changed = (pages: string[]) => act(async () => void window.dispatchEvent(new CustomEvent("flowplan:workspace-changed", { detail: pages })));
const since = (n: number) => asked.slice(n);

type Row = { id: string; position: number; title: string };
function database(rows: Row[]) {
  let seq = 1;
  const log: { seq: number; row: Row }[] = [];
  const page = { id: "db", workspace_id: "w", kind: "database", title: "Aufgaben", space_id: "s", parent_id: null, updated_at: "1" };
  return {
    change(row: Row) {
      Object.assign(rows.find((r) => r.id === row.id)!, row);
      log.push({ seq: ++seq, row: { ...row } });
    },
    rename: (title: string) => void (page.title = title),
    answer(url: URL) {
      assert.equal(url.searchParams.get("rows"), "window");
      const from = Number(url.searchParams.get("rowsSince")?.split(".")[0] ?? 0);
      const head = { page: { ...page }, role: "owner", rowsCursor: `${seq}.p`, related: {}, database: { fields: [] } };
      return from ? { ...head, rowsDelta: { changed: log.filter((e) => e.seq > from).map((e) => e.row), removed: [] } } : { ...head, rows: rows.map((r) => ({ ...r })) };
    },
  };
}
type Pane = { page: { id: string; title: string; workspace_id: string }; rows?: Row[]; related?: Record<string, never[]> };
function pane(live: boolean, pageId = "db") {
  const seen: { data: Pane | null; failed: unknown; drawn: number; reload: () => Promise<void> } = { data: null, failed: null, drawn: 0, reload: async () => {} };
  function Frame({ live }: { live: boolean }) {
    const got = usePanePage<never>({ pageId, workspaceId: "w", cachePolicy: () => "memory", live });
    Object.assign(seen, { data: got.data, failed: got.failed, reload: got.reload, drawn: seen.drawn + 1 });
    return null;
  }
  return { seen, element: (on = live) => h(Frame, { live: on }) };
}

test("a database beside the page: an unchanged reload is an empty 304 that draws nothing", async (t) => {
  clock(t);
  appCache().scope("u1");
  const db = database([{ id: "a", position: 1, title: "A" }, { id: "b", position: 2, title: "B" }]);
  answerOf = (url) => db.answer(url);
  asked.length = 0;
  const { seen, element } = pane(false);
  const view = await show(element());
  assert.deepEqual(seen.data?.rows?.map((r) => r.title), ["A", "B"]);
  assert.equal(asked.length, 1);
  // The first reload asks with the records' cursor: nothing but the page's head.
  await pass(t, 10_000);
  const kept = seen.data?.rows?.[0];
  assert.match(asked[1].url, /rowsSince=1\.p/);
  const drawn = seen.drawn;
  await pass(t, 60_000);
  assert.deepEqual(since(2).map((a) => a.status), [304, 304, 304, 304, 304, 304]);
  assert.equal(seen.drawn, drawn);
  // One record changed: only that one comes, the others stay the same objects.
  db.change({ id: "b", position: 2, title: "B2" });
  await pass(t, 10_000);
  assert.deepEqual(seen.data?.rows?.map((r) => r.title), ["A", "B2"]);
  assert.equal(seen.data?.rows?.[0], kept);
  // The copy for the next visit has it too.
  assert.equal(appCache().get<Pane>(pageKey("db"))?.value, seen.data);
  await view.close();
  appCache().clear();
});

test("with the live signal the frame asks when something changed, and rarely besides", async (t) => {
  clock(t);
  appCache().scope("u1");
  const db = database([{ id: "a", position: 1, title: "A" }]);
  answerOf = (url) => db.answer(url);
  asked.length = 0;
  const { seen, element } = pane(true);
  const view = await show(element());
  await pass(t, 29_000);
  assert.equal(asked.length, 1);
  await pass(t, 1_000);
  assert.equal(asked.length, 2);
  // Another page changed: nothing to ask.
  await changed(["other"]);
  await pass(t, 6_000);
  assert.equal(asked.length, 2);
  db.change({ id: "a", position: 1, title: "A2" });
  await changed(["db"]);
  await pass(t, 1_000);
  assert.equal(asked.length, 3);
  assert.equal(seen.data?.rows?.[0].title, "A2");
  // The signal is gone (no connection to it): as often as before.
  await view.render(element(false));
  const before = asked.length;
  await pass(t, 20_000);
  assert.equal(asked.length, before + 2);
  await view.close();
  appCache().clear();
});

test("a change told while an answer is under way is asked for after it; an older answer does not win", async (t) => {
  clock(t);
  appCache().scope("u1");
  const db = database([{ id: "a", position: 1, title: "A" }]);
  answerOf = (url) => db.answer(url);
  const { seen, element } = pane(true);
  const view = await show(element());
  const held: (() => void)[] = [];
  hold = (go) => void held.push(go);
  await changed(["db"]);
  await pass(t, 1_000);
  assert.equal(held.length, 1);
  db.change({ id: "a", position: 1, title: "A2" });
  await changed(["db"]);
  await pass(t, 6_000);
  assert.equal(held.length, 1, "one at a time");
  await act(async () => held.shift()!());
  await settle();
  assert.equal(held.length, 1, "asked again: the first answer was from before the change");
  await act(async () => held.shift()!());
  await settle();
  assert.equal(seen.data?.rows?.[0].title, "A2");
  // Two at once (after a change made here): the one asked later wins.
  db.rename("Alt");
  const older = seen.reload();
  await settle();
  db.rename("Neu");
  const newer = seen.reload();
  await settle();
  await act(async () => held.pop()!());
  await newer;
  await act(async () => held.pop()!());
  await older;
  await settle();
  assert.equal(seen.data?.page.title, "Neu");
  hold = null;
  await view.close();
  appCache().clear();
});

test("a frame whose page is gone forgets its copy; without a connection the copy stays", async (t) => {
  clock(t);
  appCache().scope("u1");
  const db = database([{ id: "a", position: 1, title: "A" }]);
  answerOf = (url) => db.answer(url);
  const { seen, element } = pane(false);
  const view = await show(element());
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  await pass(t, 10_000);
  assert.equal(seen.data?.rows?.length, 1);
  assert.equal(seen.failed, null);
  globalThis.fetch = fetchBefore;
  answerOf = () => new Error("Seite nicht gefunden.");
  await pass(t, 10_000);
  assert.equal(seen.data, null);
  assert.equal((seen.failed as unknown as { status: number }).status, 404);
  assert.equal(appCache().get(pageKey("db")), undefined);
  await view.close();
  appCache().clear();
});

test("a proxy's 404 while the server restarts does not take the page away", async (t) => {
  clock(t);
  appCache().scope("u1");
  const db = database([{ id: "a", position: 1, title: "A" }]);
  answerOf = (url) => db.answer(url);
  const { seen, element } = pane(false);
  const view = await show(element());
  answerOf = () => PROXY;
  await pass(t, 10_000);
  assert.equal(seen.data?.rows?.length, 1);
  assert.equal(seen.failed, null);
  assert.ok(appCache().get(pageKey("db")));
  // Back again, it follows as before.
  answerOf = (url) => db.answer(url);
  db.change({ id: "a", position: 1, title: "A2" });
  await pass(t, 10_000);
  assert.equal(seen.data?.rows?.[0].title, "A2");
  await view.close();
  appCache().clear();
});

test("a refusal overtaken by a newer answer does not take the page away", async (t) => {
  clock(t);
  appCache().scope("u1");
  const db = database([{ id: "a", position: 1, title: "A" }]);
  answerOf = (url) => db.answer(url);
  const { seen, element } = pane(true);
  const view = await show(element());
  const held: (() => void)[] = [];
  hold = (go) => void held.push(go);
  // Locked for a moment, then open again.
  answerOf = () => new Error("Seite nicht gefunden.");
  const older = seen.reload();
  await settle();
  answerOf = (url) => db.answer(url);
  const newer = seen.reload();
  await settle();
  await act(async () => held.pop()!());
  await newer;
  await act(async () => held.pop()!());
  await older;
  await settle();
  assert.equal(seen.data?.rows?.length, 1);
  assert.equal(seen.failed, null);
  hold = null;
  await view.close();
  appCache().clear();
});

test("a reload that never gets its answer holds the next ones up only for a while", async (t) => {
  clock(t);
  appCache().scope("u1");
  const db = database([{ id: "a", position: 1, title: "A" }]);
  answerOf = (url) => db.answer(url);
  const { seen, element } = pane(false);
  const view = await show(element());
  const held: (() => void)[] = [];
  hold = (go) => void held.push(go);
  await pass(t, 30_000);
  assert.equal(held.length, 1, "one at a time");
  hold = null;
  db.change({ id: "a", position: 1, title: "A2" });
  await pass(t, 10_000);
  assert.equal(seen.data?.rows?.[0].title, "A2");
  // The first one's answer comes after all: too late, and the reloads go on.
  await act(async () => held[0]());
  await settle();
  assert.equal(seen.data?.rows?.[0].title, "A2");
  db.change({ id: "a", position: 1, title: "A3" });
  await pass(t, 10_000);
  assert.equal(seen.data?.rows?.[0].title, "A3");
  await view.close();
  appCache().clear();
});

test("a frame watches its page, the related databases and what a dashboard's tiles show", () => {
  assert.deepEqual(watchedPages("p", null), ["p"]);
  assert.deepEqual(watchedPages("p", { page: {} as never, related: { r: [] }, dashboard: { tiles: [{ source: "d" }, { text: "" }] } }), ["p", "r", "d"]);
});

test("what is asked for again and again keeps its tag while other pages come and go", async () => {
  const { apiIfChanged } = await import("../components/ui");
  answerOf = (url) => ({ page: url.pathname });
  const open = await apiIfChanged("/api/pages/open");
  for (let i = 0; i < 30; i++) {
    await apiIfChanged(`/api/pages/other-${i}`);
    if (i % 5 === 0) assert.equal(await apiIfChanged("/api/pages/open"), open, String(i));
  }
  // The others do not stay for good.
  asked.length = 0;
  await apiIfChanged("/api/pages/other-0");
  assert.equal(asked[0].tag, null);
});

const record = (props: object = {}) =>
  h(RowDocument, { pageId: "db", rowId: "r1", place: { id: "db" } as never, userId: "u1", pages: [], members: [], editable: true, onError: () => {}, onChanged: async () => {}, ...props });
const text = (over: object = {}) => ({ html: "<p>Hallo</p>", state: "AAA=", generation: "g1", snapshots: [{ id: "v1", created_at: "2026-01-01 10:00:00" }], ...over });

test("an open record asks with the last answer's tag, and once a minute while its live channel is open", async (t) => {
  clock(t);
  appCache().scope("u1");
  // The database is kept: so is its record.
  appCache().set(pageKey("db"), {}, { policy: "memory" });
  answerOf = () => text();
  asked.length = 0;
  const view = await show(record());
  assert.equal(asked.length, 1);
  assert.ok(asked[0].visit, "opening it counts as a visit");
  const copy = appCache().get(rowKey("db", "r1"));
  assert.ok(copy);
  await pass(t, 16_000);
  assert.deepEqual(since(1).map((a) => [a.status, a.visit]), [[304, false], [304, false]]);
  assert.equal(appCache().get(rowKey("db", "r1")), copy, "not written again");
  setLiveState("db:r1:g1", true);
  const before = asked.length;
  await pass(t, 56_000);
  assert.equal(asked.length, before);
  await pass(t, 8_000);
  assert.equal(asked.length, before + 1);
  setLiveState("db:r1:g1", false);
  await pass(t, 8_000);
  assert.equal(asked.length, before + 2);
  await view.close();
  appCache().clear();
});

test("a record asks on after a proxy's 404 while the server restarts, and no more once it is gone", async (t) => {
  clock(t);
  appCache().scope("u1");
  answerOf = () => text();
  asked.length = 0;
  const view = await show(record());
  answerOf = () => PROXY;
  await pass(t, 8_000);
  answerOf = () => text();
  await pass(t, 8_000);
  assert.deepEqual(since(1).map((a) => a.status), [304]);
  answerOf = () => new Error("Eintrag nicht gefunden.");
  await pass(t, 24_000);
  assert.deepEqual(since(2).map((a) => a.status), [404]);
  await view.close();
  appCache().clear();
});

test("a version restored elsewhere: the record's new text comes at once, also with the live channel open", async (t) => {
  clock(t);
  appCache().scope("u1");
  answerOf = () => text();
  const view = await show(record());
  await settle();
  const editor = () => g.editorProps as { generation: string; onStatus: (status: string) => void };
  assert.equal(editor()?.generation, "g1");
  setLiveState("db:r1:g1", true);
  answerOf = () => text({ html: "<p>Alt</p>", generation: "g2" });
  await act(async () => editor().onStatus("reloading"));
  await settle();
  assert.equal(editor().generation, "g2");
  setLiveState("db:r1:g1", false);
  await view.close();
  appCache().clear();
});
