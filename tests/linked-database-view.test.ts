// The block of an embedded database (components/linked-database.tsx) against
// a small server: what it shows after a change the server refused.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

// The view itself (components/database-view.tsx) is a stand-in that keeps
// what it was given.
registerHooks({
  resolve: (name, context, next) =>
    name === "next/error"
      ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true }
      : name === "next/dynamic"
        ? { url: "data:text/javascript,export default ()=>(props)=>(globalThis.__view=props,null)", shortCircuit: true }
        : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "history", "localStorage", "sessionStorage", "Node", "HTMLElement", "Element", "Event", "CustomEvent", "KeyboardEvent", "MutationObserver", "ResizeObserver", "IntersectionObserver", "DOMParser", "getComputedStyle", "matchMedia", "requestAnimationFrame", "cancelAnimationFrame"])
  g[key] = (win as unknown as Record<string, unknown>)[key];
Object.assign(g, { window: win, IS_REACT_ACT_ENVIRONMENT: true });
Object.assign(win, { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: NodeJS.Timeout) => clearTimeout(id) });
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, userAgent: "", platform: "" }, configurable: true });

const block = "00000000-0000-4000-8000-000000000001";
const server = { title: "A", refuse: false, down: false, hold: null as null | ((go: () => void) => void), reads: 0 };
// The commands the server took, as it tells them apart; the answers still to get lost.
const commands: { key: string; body: string }[] = [];
let lost = 0;
const body = () => ({
  page: { id: "src", workspace_id: "w", kind: "database", title: "Quelle", space_id: "s", parent_id: null, updated_at: "1" },
  role: "owner",
  hostRole: "owner",
  hostLocked: false,
  sourceVersion: 1,
  related: {},
  rows: [{ id: "r", page_id: "src", position: 1, version: 1, cells: { title: server.title } }],
  database: { fields: [{ id: "title", name: "Name", type: "text" }], views: [], version: 1 },
});
globalThis.fetch = (async (_: string, init?: RequestInit) => {
  const command = !!init?.body;
  if (command) {
    commands.push({ key: new Headers(init.headers).get("Idempotency-Key")!, body: String(init.body) });
    if (lost && lost--) throw new TypeError("Failed to fetch");
  }
  const refused = command && server.refuse;
  if (!command) server.reads++;
  if (!command && server.down) return new Response("<h1>Bad Gateway</h1>", { status: 502, headers: { "Content-Type": "text/html" } });
  const text = JSON.stringify(refused ? { error: "Inzwischen geändert." } : command ? { data: body(), state: "", result: { ok: true } } : body());
  if (server.hold) await new Promise<void>((go) => server.hold!(go));
  return new Response(text, { status: refused ? 409 : 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { Editor, EditorContent } = await import("@tiptap/react");
const { documentExtensions } = await import("../lib/document-schema");
const { linkedDatabaseNode } = await import("../components/linked-database");
const { forgetImport, importBegun, rowsImport } = await import("../lib/unfinished-imports");
const { importRun } = await import("../lib/upload-retry");

type Shown = { data: { rows: { cells: Record<string, unknown> }[] }; mutate: (m: Record<string, unknown>) => Promise<unknown>; onError: (message: string) => void };
const view = () => g.__view as Shown;
const title = () => view().data.rows[0].cells.title;
const settle = () => act(async () => new Promise<void>((done) => setImmediate(() => setImmediate(() => setImmediate(done)))));
const pass = async (t: TestContext, ms: number) => {
  for (let left = ms; left > 0; left -= 500) await act(async () => t.mock.timers.tick(Math.min(500, left)));
  await settle();
};

async function open(t: TestContext) {
  Object.assign(server, { title: "A", refuse: false, down: false, hold: null, reads: 0 });
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 1_800_000_000_000 });
  const own = linkedDatabaseNode(() => ({ pageId: "host", userId: "u", pages: [], members: [], generation: "1", update: () => "", receive: () => {} }));
  const editor = new Editor({
    extensions: [...documentExtensions.filter((e) => e.name !== own.name), own],
    content: `<p>Oben</p><div data-linked-database="${block}" data-linked-source="src" data-linked-version="1" data-linked-views="[]">x</div>`,
  });
  const element = document.body.appendChild(document.createElement("div"));
  const root = createRoot(element);
  await act(async () => root.render(h(EditorContent, { editor })));
  await pass(t, 500);
  return {
    message: () => element.querySelector(".linked-database-error")?.firstChild?.textContent ?? null,
    change: (to: string) => view().mutate({ action: "row.update", rowId: "r", version: 1, cells: { title: to } }).catch((error: Error) => view().onError(error.message)),
    close: async () => {
      await act(async () => root.unmount());
      editor.destroy();
      element.remove();
    },
  };
}

test("a refused change goes back to what the server has now, and its message stays", async (t) => {
  const block = await open(t);
  assert.equal(title(), "A");
  // Changed by somebody else, no signal about it.
  Object.assign(server, { title: "B", refuse: true });
  await act(() => block.change("C"));
  await settle();
  assert.equal(title(), "B");
  assert.equal(block.message(), "Inzwischen geändert.");
  await pass(t, 9_000);
  assert.equal(block.message(), "Inzwischen geändert.");
  await pass(t, 2_000);
  assert.equal(block.message(), null);
  await block.close();
});

test("a reload under way when a change is refused is not lost", async (t) => {
  const block = await open(t);
  const held: (() => void)[] = [];
  server.title = "B";
  server.hold = (go) => void held.push(go);
  await act(async () => void window.dispatchEvent(new CustomEvent("flowplan:workspace-changed", { detail: ["src"] })));
  await pass(t, 500);
  server.refuse = true;
  let sent!: Promise<unknown>;
  await act(async () => void (sent = block.change("C")));
  assert.equal(title(), "C", "at once");
  server.hold = null;
  held.forEach((go) => go());
  await act(() => sent);
  await settle();
  assert.equal(title(), "B");
  await block.close();
});

test("a refresh that failed is tried again soon, and nothing is asked while nothing changes", async (t) => {
  const block = await open(t);
  assert.equal(server.reads, 1);
  await pass(t, 9_000);
  assert.equal(server.reads, 1);
  Object.assign(server, { title: "B", down: true });
  await act(async () => void window.dispatchEvent(new CustomEvent("flowplan:workspace-changed", { detail: ["src"] })));
  await pass(t, 3_000);
  // What was there stays meanwhile.
  assert.equal(title(), "A");
  assert.ok(server.reads > 1);
  server.down = false;
  await pass(t, 3_000);
  assert.equal(title(), "B");
  const reads = server.reads;
  await pass(t, 9_000);
  assert.equal(server.reads, reads);
  await block.close();
});

test("an import whose answer got lost goes again as the same command, so its records come in once", async (t) => {
  const block = await open(t);
  commands.length = 0;
  lost = 1;
  const reads = server.reads;
  const run = importRun(rowsImport("src", "file"));
  await act(async () => void (await run.send({ action: "rows.import", pageId: "src", rows: [{ title: "Neu" }] }, view().mutate, { wait: async () => {} })));
  await settle();
  assert.equal(commands.length, 2);
  assert.deepEqual(commands[1], commands[0]);
  assert.equal(server.reads, reads + 1);
  await block.close();
});

test("records deleted here or in My tasks: an import into their database that lost its answer asks before it goes on", async (t) => {
  const block = await open(t);
  const { api } = await import("../components/ui");
  const inMyTasks = (op: string) => api("/api/command", { action: "tasks.batch", op: { kind: op }, items: [{ kind: "task", pageId: "doc" }, { kind: "record", pageId: "src", rowId: "r" }] });
  const inView = () => view().mutate({ action: "row.delete", pageId: "src", rowId: "r" });
  for (const remove of [inView, () => inMyTasks("delete")]) {
    const scope = rowsImport("src", "other file");
    const run = importRun(scope);
    await assert.rejects(run.send({ action: "rows.import" }, async () => Promise.reject(new TypeError("Failed to fetch")), { wait: async () => {} }));
    run.end(false);
    await act(async () => void (await inMyTasks("done")));
    assert.equal(importBegun(scope), false);
    await act(async () => void (await remove()));
    assert.equal(importBegun(scope), true);
    forgetImport(scope);
  }
  await block.close();
});
