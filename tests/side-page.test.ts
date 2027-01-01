// A database beside the open page (components/use-side-page.ts): a dashboard
// tile, a record opened from a relation. It asks as the main frame does –
// slim records, then only what changed, an empty 304 while nothing did – and
// two views of one database that ask in the same moment share the answer.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({
  resolve: (name, context, next) => (name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true } : next(name, context)),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "history", "localStorage", "sessionStorage", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver"]) g[key] = (win as unknown as Record<string, unknown>)[key];
Object.assign(g, { window: win, IS_REACT_ACT_ENVIRONMENT: true });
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
  // Held until released.
  hold: null as null | ((answer: () => void) => void),
  reset() {
    Object.assign(server, { rows: [], log: [], seq: 1, refuse: 0, paged: false, hold: null });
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
  } else if (server.refuse) body = { error: "Nein." };
  else {
    const from = Number(url.searchParams.get("rowsSince")?.split(".")[0] ?? 0);
    const head = { page: { id: "db", workspace_id: "w", kind: "database", title: "Kunden", space_id: "s", parent_id: null, updated_at: "1" }, role: "owner", related: { other: [] }, database: { fields: [], views: [], version: 1 }, rowsCursor: `${server.seq}.p` };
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
const { useSidePage } = await import("../components/use-side-page");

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
