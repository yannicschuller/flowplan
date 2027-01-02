// A database beside the open page (components/use-side-page.ts): a dashboard
// tile, a record opened from a relation. It asks as the main frame does –
// slim records, then only what changed, an empty 304 while nothing did – and
// two views of one database that ask in the same moment share the answer.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({
  resolve: (name, context, next) =>
    name === "next/error"
      ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true }
      : // The view of a related record: a stand-in that names it.
        name === "./database-view"
        ? { url: "data:text/javascript,export default (props)=>'View of '+props.record?.id", shortCircuit: true }
        : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "history", "localStorage", "sessionStorage", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver", "NodeFilter", "getComputedStyle"]) g[key] = (win as unknown as Record<string, unknown>)[key];
Object.assign(g, { window: win, EventTarget: win.EventTarget, IS_REACT_ACT_ENVIRONMENT: true });
Object.assign(win, { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: NodeJS.Timeout) => clearTimeout(id) });
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, userAgent: "" }, configurable: true });

// The server: one database, whose changes each have a number.
type Row = { id: string; position: number; cells: Record<string, unknown>; version: number };
type Asked = { url: string; status: number; command?: Record<string, unknown> };
const asked: Asked[] = [];
const server = {
  rows: [] as Row[],
  log: [] as { seq: number; row: Row }[],
  seq: 1,
  refuse: 0,
  paged: false,
  // Down after the next change is stored.
  breaks: false,
  // Held until released.
  hold: null as null | ((answer: () => void) => void),
  reset() {
    Object.assign(server, { rows: [], log: [], seq: 1, refuse: 0, paged: false, breaks: false, hold: null });
    asked.length = 0;
  },
  change(id: string, cells: Record<string, unknown>) {
    const row = server.rows.find((r) => r.id === id)!;
    Object.assign(row, { cells: { ...row.cells, ...cells }, version: row.version + 1 });
    server.log.push({ seq: ++server.seq, row: { ...row } });
  },
};
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const url = new URL(input, "https://flowplan.test");
  const command = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
  // What the request reads is what there is when it comes in.
  let body: unknown,
    status = server.refuse || 200;
  if (command) {
    if (!server.refuse) server.change(String(command.rowId), command.cells as Record<string, unknown>);
    body = server.refuse ? { error: "Nein." } : { ok: true };
    if (server.breaks) server.refuse = 500;
  } else if (server.refuse) body = { error: "Nein." };
  else {
    const from = Number(url.searchParams.get("rowsSince")?.split(".")[0] ?? 0);
    const head = { page: { id: url.pathname.split("/").at(-1), workspace_id: "w", kind: "database", title: "Kunden", space_id: "s", parent_id: null, updated_at: "1" }, role: "owner", related: { other: [] }, database: { fields: [], views: [], version: 1 }, rowsCursor: `${server.seq}.p` };
    body = server.paged
      ? { ...head, rows: [], rowsPaged: { total: server.rows.length } }
      : from
        ? { ...head, rowsDelta: { changed: server.log.filter((e) => e.seq > from).map((e) => e.row), removed: [] } }
        : { ...head, rows: server.rows.map((r) => ({ ...r })) };
  }
  const text = JSON.stringify(body),
    tag = `"${text}"`;
  const headers = new Headers(init?.headers);
  if (!command && status === 200 && headers.get("If-None-Match") === tag) status = 304;
  asked.push({ url: input, status, ...(command ? { command } : {}) });
  if (server.hold) await new Promise<void>((done) => server.hold!(done));
  return status === 304 ? new Response(null, { status }) : new Response(text, { status, headers: { "Content-Type": "application/json", ETag: tag } });
}) as typeof fetch;

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { appCache, pageKey } = await import("../lib/swr-cache");
const { askTogether, useSidePage } = await import("../components/use-side-page");
const { useInstantChanges } = await import("../components/use-instant-changes");
const { RelatedRecord } = await import("../components/related-record");

const settle = () => act(async () => new Promise<void>((done) => setImmediate(() => setImmediate(() => setImmediate(done)))));
const clock = (t: TestContext) => t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 1_800_000_000_000 });
const pass = async (t: TestContext, ms: number) => {
  for (let left = ms; left > 0; left -= 500) await act(async () => t.mock.timers.tick(Math.min(500, left)));
  await settle();
};
const changed = (pages: string[]) => act(async () => void window.dispatchEvent(new CustomEvent("flowplan:workspace-changed", { detail: pages })));
type Side = ReturnType<typeof useSidePage<never>>;
type Seen = { got: Side; drawn: number; titles: () => unknown[] };
async function show(count: number, options: { rows: "window" | "slim"; timer: boolean }) {
  const seen: Seen[] = Array.from({ length: count }, () => ({ got: null as unknown as Side, drawn: 0, titles: () => [] }));
  function View({ at }: { at: number }) {
    const got = useSidePage<never>("db", { ...options, pages: [] });
    seen[at].got = got;
    seen[at].drawn++;
    seen[at].titles = () => ((got.data as { rows: Row[] } | null)?.rows ?? []).map((r) => r.cells.title);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(seen.map((_, at) => h(View, { key: at, at }))));
  await settle();
  return { seen, close: () => act(async () => root.unmount()) };
}
const row = (id: string, title: string): Row => ({ id, position: Number(id), cells: { title }, version: 1 });

test("two tiles of one database: one request, then only what changed, and nothing drawn without a change", async (t) => {
  clock(t);
  appCache().scope("u1");
  server.reset();
  server.rows = [row("1", "A"), row("2", "B")];
  const { seen, close } = await show(2, { rows: "window", timer: false });
  assert.deepEqual(seen.map((s) => s.titles()), [["A", "B"], ["A", "B"]]);
  assert.deepEqual(asked.map((a) => a.url), ["/api/pages/db?rows=window"]);
  await pass(t, 60_000);
  assert.equal(asked.length, 1, "no timer");
  server.change("2", { title: "B2" });
  await changed(["db"]);
  await pass(t, 2_500);
  assert.deepEqual(seen.map((s) => s.titles()), [["A", "B2"], ["A", "B2"]]);
  assert.equal(asked.length, 2, "one request for both");
  assert.match(asked[1].url, /rowsSince=1\.p/);
  // A change of a database its relations point to (rollups) counts too.
  await changed(["other"]);
  await pass(t, 2_500);
  const drawn = seen[0].drawn;
  await changed(["other"]);
  await pass(t, 2_500);
  assert.equal(asked.at(-1)!.status, 304);
  assert.equal(seen[0].drawn, drawn);
  await close();
  assert.ok(appCache().get(pageKey("db")), "kept for the next opening");
  appCache().clear();
});

test("a related record: the kept copy at once, every record, by the timer without a signal", async (t) => {
  clock(t);
  appCache().scope("u1");
  server.reset();
  server.rows = [row("1", "A")];
  const first = await show(1, { rows: "slim", timer: true });
  assert.deepEqual(asked.map((a) => a.url), ["/api/pages/db?rows=slim"]);
  server.change("1", { title: "A2" });
  await pass(t, 12_500);
  assert.deepEqual(first.seen[0].titles(), ["A2"]);
  await first.close();
  // The same database again: shown before the server answers, then a delta.
  const held: (() => void)[] = [];
  server.change("1", { title: "A3" });
  server.hold = (done) => void held.push(done);
  const second = await show(1, { rows: "slim", timer: true });
  assert.deepEqual(second.seen[0].titles(), ["A2"]);
  assert.match(asked.at(-1)!.url, /rows=slim&rowsSince=2\.p/);
  server.hold = null;
  held.forEach((done) => done());
  await settle();
  assert.deepEqual(second.seen[0].titles(), ["A3"]);
  await second.close();
  appCache().clear();
});

test("access taken away: nothing stays, neither on screen nor kept; a failed reload leaves it", async (t) => {
  clock(t);
  appCache().scope("u1");
  server.reset();
  server.rows = [row("1", "A")];
  const { seen, close } = await show(1, { rows: "slim", timer: true });
  await pass(t, 500);
  server.refuse = 500;
  await seen[0].got.load().catch(() => {});
  await settle();
  assert.deepEqual(seen[0].titles(), ["A"]);
  await pass(t, 500);
  server.refuse = 403;
  await seen[0].got.load().catch(() => {});
  await settle();
  assert.equal(seen[0].got.data, null);
  assert.ok(seen[0].got.failed);
  assert.equal(appCache().get(pageKey("db")), undefined);
  await close();
  appCache().clear();
});

test("an answer is shared only while it is on its way: asked after it, the server is asked again", async () => {
  server.reset();
  server.rows = [row("1", "A")];
  await Promise.all([askTogether("/api/pages/db", null), askTogether("/api/pages/db", null)]);
  assert.equal(asked.length, 1);
  server.change("1", { title: "B" });
  const next = await askTogether<{ rows: Row[] }>("/api/pages/db", null);
  assert.equal(next!.data.rows[0].cells.title, "B");
});

test("another database in the same place does not wait for the one before", async () => {
  appCache().scope("u1");
  server.reset();
  server.rows = [row("1", "A")];
  let side = null as unknown as Side;
  function View({ of }: { of: string }) {
    side = useSidePage<never>(of, { rows: "slim", timer: false, pages: [] });
    return null;
  }
  const held: (() => void)[] = [];
  server.hold = (done) => void held.push(done);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(h(View, { of: "db" })));
  await act(async () => root.render(h(View, { of: "db2" })));
  await settle();
  assert.deepEqual(asked.map((a) => a.url), ["/api/pages/db?rows=slim", "/api/pages/db2?rows=slim"]);
  // The answers come the other way round.
  server.hold = null;
  held[1]();
  await settle();
  held[0]();
  await settle();
  assert.equal((side.data as unknown as { page: { id: string } }).page.id, "db2");
  await act(async () => root.unmount());
  appCache().clear();
});

test("a record made a moment ago is waited for, not called unavailable over the kept copy", async () => {
  appCache().scope("u1");
  server.reset();
  server.rows = [row("1", "A")];
  await (await show(1, { rows: "slim", timer: false })).close();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const text = () => document.body.textContent ?? "";
  const open = (rowId: string) =>
    act(async () =>
      root.render(h(RelatedRecord, { target: { pageId: "db", rowId }, onClose: () => {}, onOpenInDatabase: () => {}, onChanged: async () => {}, onError: () => {}, userId: "u1", members: [], pages: [] })),
    );
  const held: (() => void)[] = [];
  server.rows.push(row("2", "Neu"));
  server.log.push({ seq: ++server.seq, row: row("2", "Neu") });
  server.hold = (done) => void held.push(done);
  await open("2");
  await settle();
  assert.doesNotMatch(text(), /nicht verfügbar|View of/);
  server.hold = null;
  held.forEach((done) => done());
  await settle();
  assert.match(text(), /View of 2/);
  // One that is not there after the answer either is named so.
  await open("3");
  await settle();
  assert.match(text(), /Dieser Eintrag ist nicht verfügbar/);
  await act(async () => root.unmount());
  appCache().clear();
});

// A view that changes records: what it drew, in order.
async function changing(options: { rows: "window" | "slim"; timer: boolean }) {
  type Data = { rows: Row[]; page: { id: string } };
  const view = { side: null as unknown as Side, run: null as unknown as (title: string) => Promise<unknown>, drawn: [] as unknown[] };
  function View() {
    const side = useSidePage<never>("db", { ...options, pages: [] });
    const { shown, run } = useInstantChanges(side.data as never, { id: "u1", name: "Ada" });
    view.side = side;
    view.run = (title) => {
      const body = { action: "row.update", pageId: "db", rowId: "1", version: 1, cells: { title } };
      return run(body, async () => {
        const answer = await fetch("/api/command", { method: "POST", body: JSON.stringify(body) });
        if (!answer.ok) throw new Error("Nein.");
        return answer.json();
      }, side.load);
    };
    const title = (shown as Data | null)?.rows?.find((r) => r.id === "1")?.cells.title;
    if (view.drawn.at(-1) !== title) view.drawn.push(title);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(h(View)));
  await settle();
  return { view, close: () => act(async () => root.unmount()) };
}

test("an own change shows at once and stays until the stored one is there", async () => {
  appCache().scope("u1");
  server.reset();
  server.rows = [row("1", "A"), row("2", "B")];
  const { view, close } = await changing({ rows: "slim", timer: false });
  const held: (() => void)[] = [];
  server.hold = (done) => void held.push(done);
  let saved!: Promise<unknown>;
  await act(async () => void (saved = view.run("Neu")));
  assert.deepEqual(view.drawn, ["A", "Neu"], "before any answer");
  server.hold = null;
  held.splice(0).forEach((done) => done());
  await act(() => saved);
  await settle();
  assert.deepEqual(view.drawn, ["A", "Neu"], "the old value never came back");
  assert.equal((view.side.data as unknown as { rows: Row[] }).rows[0].cells.title, "Neu");
  // Somebody else's later change shows: the layer is gone.
  server.change("1", { title: "Anders" });
  await act(() => view.side.load());
  assert.equal(view.drawn.at(-1), "Anders");
  await close();
  appCache().clear();
});

test("a refused change goes back; one that was saved stays although the reload failed", async () => {
  appCache().scope("u1");
  server.reset();
  server.rows = [row("1", "A")];
  const { view, close } = await changing({ rows: "slim", timer: false });
  const held: (() => void)[] = [];
  Object.assign(server, { refuse: 409, hold: (done: () => void) => void held.push(done) });
  let refused!: Promise<unknown>;
  await act(async () => void (refused = assert.rejects(view.run("Neu"), /Nein/)));
  server.hold = null;
  held.forEach((done) => done());
  await act(() => refused);
  assert.deepEqual(view.drawn, ["A", "Neu", "A"]);
  // The change is taken, then the line goes.
  Object.assign(server, { refuse: 0, breaks: true });
  await act(() => view.run("Gespeichert"));
  assert.equal(view.drawn.at(-1), "Gespeichert");
  assert.equal((view.side.data as unknown as { rows: Row[] }).rows[0].cells.title, "A");
  Object.assign(server, { refuse: 0, breaks: false });
  server.change("1", { title: "Anders" });
  await act(() => view.side.load());
  assert.equal(view.drawn.at(-1), "Anders");
  await close();
  appCache().clear();
});

test("in a large database the change stays until the window of the new state is there", async () => {
  appCache().scope("u1");
  server.reset();
  server.rows = [row("1", "A")];
  server.paged = true;
  const { view, close } = await changing({ rows: "window", timer: false });
  const window_ = (title: string, cursor: string) => () => ({ rows: [{ ...row("1", title) }] as never, info: { viewId: "v", query: "", all: false, total: 1, cursor } });
  await act(async () => view.side.onRows(window_("A", "1.p")));
  await act(() => view.run("Neu"));
  await settle();
  assert.deepEqual(view.drawn, ["A", "Neu"]);
  await act(async () => view.side.onRows(window_("Neu!", "2.p")));
  assert.deepEqual(view.drawn, ["A", "Neu", "Neu!"]);
  await close();
  appCache().clear();
});
