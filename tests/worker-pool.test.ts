// Long CPU work in worker threads (lib/worker-pool.ts, #383 #14): every
// moved job gives what it gives on the request thread, the event loop
// keeps turning meanwhile, audit entries are written by the request
// thread, errors keep their HTTP status, and the queue, timeouts and the
// shutdown are bounded. SQLite and PostgreSQL (DATABASE_URL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-worker-pool-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_WORKERS = "2";
const { run, id, one, all, transaction } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, database } = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { writeWhiteboard } = await import("../lib/whiteboard");
const { exportDocx } = await import("../lib/export-docx");
const { exportEpub } = await import("../lib/export-epub");
const { exportPrintHtml } = await import("../lib/export-pdf");
const { nativePdfSource } = await import("../lib/export-native-pdf");
const { exportJira } = await import("../lib/export-jira");
const { exportConfluence } = await import("../lib/export-confluence");
const { exportMarkdown } = await import("../lib/markdown-export");
const { exportArchive } = await import("../lib/archive");
const { parseImportOffThread } = await import("../lib/importers/parse-transfer");
const { importFileData } = await import("../lib/importers/types");
const { HttpError } = await import("../lib/auth");
const { z } = await import("zod");
const pool = await import("../lib/worker-pool");
const { readExportZip } = await import("./helpers/read-export-zip");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await person("Autorin"),
  stranger = await person("Fremd");
const wid = await createWorkspace(owner.id, "Werkstatt");
const space = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Handbuch" })) as { id: string }).id;
const page = async (title: string, kind = "document", parentId?: string) =>
  ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind, parentId })) as { id: string }).id;
const write = async (pageId: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.from([0, 0, 0, 40, 0, 0, 0, 20, 8, 6, 0, 0, 0]), Buffer.from("pixels")]);
const fid = id();
const root = await page("Wurzel"),
  child = await page("Kapitel", "document", root),
  table = await page("Tabelle", "database", root),
  board = await page("Skizze", "whiteboard", root),
  unopened = await page("Leer", "whiteboard", root);
mkdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"), { recursive: true });
writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", fid), png);
await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, root, "bild.png", "image/png", png.length, owner.id);
const long = Array.from({ length: 400 }, (_, i) => `<p>Absatz ${i} mit <strong>fett</strong> und <a href="https://example.org/${i}">Link</a>.</p>`).join("");
await write(
  root,
  `<h2>Einführung</h2><p>Siehe <a href="/#page=${child}">Kapitel</a><sup data-footnote="Notiz"></sup></p><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Erledigt</p></li></ul>` +
    `<table><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></table><img src="/api/files/${fid}" alt="Bild">` +
    `<pre><code class="language-js">const x = 1;</code></pre><div data-whiteboard="${board}" data-whiteboard-height="300"></div><div data-whiteboard="${unopened}" data-whiteboard-height="300"></div>` +
    long,
);
await write(child, `<p>Kapiteltext mit <mark>Markierung</mark>.</p>`);
const schema = await database(table);
await command(owner, { action: "database.update", pageId: table, version: schema.version, fields: [...schema.fields, { id: "amount", name: "Betrag", type: "number" }], views: schema.views });
await command(owner, { action: "rows.import", pageId: table, rows: Array.from({ length: 50 }, (_, i) => ({ [schema.fields[0].id]: `Eintrag ${i}`, amount: i })) });
{
  const doc = new Y.Doc();
  const items = doc.getMap<Y.Map<unknown>>("items");
  const note = new Y.Map<unknown>();
  for (const [key, value] of Object.entries({ type: "note", x: 10, y: 20, w: 160, h: 90, text: "Idee", color: "yellow" })) note.set(key, value);
  items.set("n1", note);
  await writeWhiteboard(board, Y.encodeStateAsUpdate(doc));
  doc.destroy();
}

// Timestamps of the moment of the export (ZIP metadata, EPUB/Word properties).
const stamp = (text: string) => text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, "<time>");
async function zipText(bytes: Buffer) {
  const entries = await readExportZip(bytes);
  return Object.fromEntries([...entries].map(([name, data]) => [name, /\.(png|jpe?g|gif|webp|pdf)$/.test(name) ? data.toString("base64") : stamp(data.toString("utf8"))]));
}
async function inThread<T>(fn: () => Promise<T>): Promise<T> {
  process.env.FLOWPLAN_WORKERS = "0";
  try {
    return await fn();
  } finally {
    process.env.FLOWPLAN_WORKERS = "2";
  }
}
async function inWorker<T>(fn: () => Promise<T>): Promise<T> {
  const before = pool.workerPoolState().completed;
  const value = await fn();
  assert.equal(pool.workerPoolState().completed, before + 1, "the job ran in a worker thread");
  return value;
}
const audits = async (action: string) => (await all<{ actor_id: string }>("SELECT actor_id FROM audit WHERE action=?", action)).length;

test("the number of threads follows FLOWPLAN_WORKERS, else the cores minus one", () => {
  assert.equal(pool.workerCount({}, 8), 7);
  assert.equal(pool.workerCount({}, 2), 1);
  assert.equal(pool.workerCount({}, 1), 1);
  assert.equal(pool.workerCount({ FLOWPLAN_WORKERS: "3" }, 8), 3);
  assert.equal(pool.workerCount({ FLOWPLAN_WORKERS: "0" }, 8), 0);
  assert.equal(pool.workerCount({ FLOWPLAN_WORKERS: "1000" }, 8), 32);
  assert.equal(pool.workerCount({ FLOWPLAN_WORKERS: "zwei" }, 4), 3);
  assert.equal(pool.workerCount({ FLOWPLAN_WORKERS: "-1" }, 4), 3);
});

test("every moved export gives in the worker what it gives on the request thread", async () => {
  const markdownZip = { spaceId: space, format: "zip" as const, includeSubpages: true, history: true };
  const markdownFile = { pageId: root, format: "markdown" as const, includeSubpages: false };
  const record = (await all<{ id: string }>("SELECT id FROM rows WHERE page_id=? ORDER BY position LIMIT 1", table))[0].id;
  const cases: [string, () => Promise<unknown>, (value: unknown) => Promise<unknown>][] = [
    ["markdown zip", () => exportMarkdown(owner, markdownZip), async (r) => ({ ...(r as object), bytes: await zipText((r as { bytes: Buffer }).bytes) })],
    ["markdown file", () => exportMarkdown(owner, markdownFile), async (r) => ({ ...(r as object), bytes: (r as { bytes: Buffer }).bytes.toString("utf8") })],
    ["docx", () => exportDocx(owner, { pageId: root }), async (r) => ({ ...(r as object), bytes: await zipText((r as { bytes: Buffer }).bytes) })],
    ["docx record", () => exportDocx(owner, { pageId: table, rowId: record }), async (r) => ({ ...(r as object), bytes: await zipText((r as { bytes: Buffer }).bytes) })],
    ["epub", () => exportEpub(owner, { spaceId: space }), async (r) => ({ ...(r as object), bytes: await zipText((r as { bytes: Buffer }).bytes) })],
    ["print", () => exportPrintHtml(owner, { pageId: root, children: true }), async (r) => ({ ...(r as object), html: stamp((r as { html: string }).html) })],
    ["jira", () => exportJira(owner, { pageId: root }), async (r) => ({ ...(r as object), bytes: (r as { bytes: Buffer }).bytes.toString("utf8") })],
    ["confluence", () => exportConfluence(owner, { pageId: root }), async (r) => ({ ...(r as object), bytes: (r as { bytes: Buffer }).bytes.toString("utf8") })],
    ["workspace archive", async () => ({ bytes: await exportArchive(owner, wid) }), async (r) => await zipText((r as { bytes: Buffer }).bytes)],
    // The PDF file's Typst document and pictures (#1205); the compiler runs elsewhere.
    ["pdf file", () => nativePdfSource(owner, { pageId: root, children: true }), async (r) => {
      const source = r as { main: string; files: [string, Uint8Array][] };
      return { ...source, files: source.files.map(([path, bytes]) => [path, Buffer.from(bytes).toString("base64")]) };
    }],
  ];
  for (const [name, job, normalise] of cases) {
    const here = await normalise(await inThread(job));
    const there = await inWorker(job);
    for (const value of Object.values(there as object)) if (value instanceof Uint8Array) assert.ok(Buffer.isBuffer(value), `${name}: bytes come back as a Buffer`);
    assert.deepEqual(await normalise(there), here, name);
  }
  // The whiteboard that was never opened stays without a row (nothing written by the export).
  assert.equal(await one("SELECT page_id FROM whiteboards WHERE page_id=?", unopened), undefined);
});

test("a worker's transaction leaves the records' activity to the request thread", async (t) => {
  // PostgreSQL refused the queue's FOR UPDATE there, logged it at every job and dropped the connection.
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  t.mock.method(process.stderr, "write", ((chunk: string | Uint8Array, ...rest: []) => {
    lines.push(String(chunk));
    return write(chunk, ...rest);
  }) as typeof process.stderr.write);
  await inWorker(() => exportMarkdown(owner, { pageId: root, format: "markdown", includeSubpages: false }));
  // The thread's output arrives through the event loop.
  await new Promise((done) => setTimeout(done, 200));
  assert.doesNotMatch(lines.join(""), /Record activity not recorded|server is read-only/);
});

test("reading an import gives the same tree in the worker", async () => {
  const { bytes } = await inThread(() => exportMarkdown(owner, { spaceId: space, format: "zip", includeSubpages: true }));
  const plain = (tree: Awaited<ReturnType<typeof parseImportOffThread>>) =>
    JSON.parse(
      JSON.stringify({ ...tree, files: [...tree.files].map(([key, file]) => [key, { key: file.key, name: file.name, mime: file.mime, data: importFileData(file).toString("base64") }]), report: tree.report ? { entries: tree.report.entries, counts: tree.report.counts } : null }),
    );
  const here = plain(await inThread(() => parseImportOffThread("handbuch.zip", bytes, "obsidian")));
  const there = plain(await inWorker(() => parseImportOffThread("handbuch.zip", bytes, "obsidian")));
  assert.ok(here.pages.length >= 3);
  assert.deepEqual(there, here);
  // An upload on disk is read by the worker itself; its attachments stay in
  // the ZIP until written (#673), with the same bytes.
  const file = join(process.env.FLOWPLAN_DATA_DIR!, "upload.zip");
  writeFileSync(file, bytes);
  assert.deepEqual(plain(await inWorker(() => parseImportOffThread("handbuch.zip", { path: file }, "obsidian"))), here);
  // A broken file fails as on the request thread: 400.
  await assert.rejects(inWorker(() => parseImportOffThread("kaputt.zip", Buffer.from("PK\u0003\u0004 kaputt"), "obsidian")), (e: unknown) => e instanceof HttpError && e.status === 400);
});

test("the event loop keeps turning while a large export runs in a worker", async () => {
  for (let i = 0; i < 12; i++) await write(await page(`Lang ${i}`, "document", root), long + long);
  let longest = 0,
    last = performance.now(),
    watching = true;
  const watch = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (watching) setImmediate(watch);
  };
  // A warm thread (its modules loaded), as on a running server.
  await exportJira(owner, { pageId: child });
  setImmediate(watch);
  const started = performance.now();
  const result = await exportMarkdown(owner, { spaceId: space, format: "zip", includeSubpages: true });
  const took = performance.now() - started;
  watching = false;
  assert.ok(result.bytes.length > 1000);
  assert.ok(longest < Math.max(150, took / 4), `event loop held ${longest.toFixed(0)} ms of ${took.toFixed(0)} ms`);
});

test("audit entries of a worker's job are written by the request thread, once", async () => {
  const before = await audits("page.jira.export");
  await inWorker(() => exportJira(owner, { pageId: child }));
  assert.equal(await audits("page.jira.export"), before + 1);
  const space0 = await audits("space.markdown.export");
  await inWorker(() => exportMarkdown(owner, { spaceId: space, format: "zip", includeSubpages: false }));
  assert.equal(await audits("space.markdown.export"), space0 + 1);
});

test("errors keep their status: no access is 403/404 as on the request thread", async () => {
  const status = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return 200;
    } catch (e) {
      assert.ok(e instanceof HttpError, String(e));
      return [e.status, e.message];
    }
  };
  for (const job of [() => exportDocx(stranger, { pageId: root }), () => exportEpub(stranger, { spaceId: space }), () => exportMarkdown(stranger, { spaceId: space, format: "zip", includeSubpages: true })]) {
    const here = await inThread(() => status(job));
    assert.notEqual(here, 200);
    assert.deepEqual(await status(job), here);
  }
  // Errors cross the thread with their kind.
  const http = pool.reviveError(pool.serializeError(new HttpError(413, "Zu groß.")));
  assert.ok(http instanceof HttpError && http.status === 413 && http.message === "Zu groß.");
  const zod = pool.reviveError(pool.serializeError(z.object({ a: z.string() }).safeParse({ a: 1 }).error));
  assert.ok(zod instanceof z.ZodError && zod.issues[0].path[0] === "a");
  const other = pool.reviveError(pool.serializeError(new TypeError("kaputt")));
  assert.ok(!(other instanceof HttpError) && other.message === "kaputt");
  assert.equal(pool.serializeError(new Error("attempt to write a readonly database")).kind, "write");
});

test("inside a transaction the work stays on the request thread (it sees the uncommitted writes)", async () => {
  const before = pool.workerPoolState().completed;
  const text = await transaction(async () => {
    await run("UPDATE pages SET title=? WHERE id=?", "Ungespeichert", child);
    const result = await exportJira(owner, { pageId: child });
    throw Object.assign(new Error("rollback"), { result });
  }).catch((e: { result: { name: string } }) => e.result);
  assert.equal(text.name, "Ungespeichert.jira.txt");
  assert.equal(pool.workerPoolState().completed, before);
});

const fake = new URL("./helpers/fake-worker.mjs", import.meta.url);
const job = (what: object, here: () => Promise<unknown> = async () => "here", timeoutMs?: number) => pool.offThread("export.docx", [what], here, { timeoutMs });

test("the queue is bounded, a job over its time ends its thread, a write runs on the request thread", async (t) => {
  await pool.resetWorkerPool(fake);
  process.env.FLOWPLAN_WORKERS = "1";
  t.after(async () => {
    process.env.FLOWPLAN_WORKERS = "2";
    await pool.resetWorkerPool();
  });
  // Results come back with Buffers, audit entries are written here.
  const audited = await audits("test.worker");
  const value = (await job({ echo: "hallo", audit: [owner.id, "test.worker", root, ""] })) as { echo: string; bytes: Buffer };
  assert.equal(value.echo, "hallo");
  assert.ok(Buffer.isBuffer(value.bytes) && value.bytes.equals(Buffer.from([1, 2, 3])));
  assert.equal(await audits("test.worker"), audited + 1);
  // One thread: one runs, 16 wait, the next is refused with 503.
  const running = Array.from({ length: 1 + pool.QUEUE_PER_WORKER }, (_, i) => job({ sleep: 30, echo: i }));
  await assert.rejects(job({ echo: "zu viel" }), (e: unknown) => e instanceof HttpError && e.status === 503 && e.message === pool.BUSY_MESSAGE);
  assert.deepEqual(((await Promise.all(running)) as { echo: number }[]).map((r) => r.echo), [...Array(1 + pool.QUEUE_PER_WORKER).keys()]);
  // Over its time: an error (500 in the routes), the thread ends, the next job gets a new one.
  const started = pool.workerPoolState().started;
  await assert.rejects(job({ hang: true }, undefined, 200), (e: unknown) => e instanceof Error && !(e instanceof HttpError) && e.message === pool.TIMEOUT_MESSAGE);
  assert.equal(((await job({ echo: "weiter" })) as { echo: string }).echo, "weiter");
  assert.equal(pool.workerPoolState().started, started + 1);
  // HttpError and ZodError keep their kind; a thread that ends fails its job only.
  await assert.rejects(job({ http: [404, "Seite nicht gefunden."] }), (e: unknown) => e instanceof HttpError && e.status === 404);
  await assert.rejects(job({ zod: true }), (e: unknown) => e instanceof z.ZodError);
  // The bundle that started the thread is not always the one whose job it
  // does: what the thread says goes to the job as it came, and only the
  // job's own module makes an HttpError of it (else the route answers 500).
  const refused = job({ sleep: 30, http: [400, "Nur als ZIP."] });
  const { slots } = (globalThis as unknown as { flowplanWorkerPool: { slots: Set<{ job: { reject: (error: unknown) => void } | null }> } }).flowplanWorkerPool;
  const given = [...slots].find((slot) => slot.job)!.job!;
  const reject = given.reject;
  let said: unknown;
  given.reject = (error) => reject((said = error));
  await assert.rejects(refused, (e: unknown) => e instanceof HttpError && e.status === 400);
  assert.deepEqual(said, { kind: "http", status: 400, message: "Nur als ZIP." });
  await assert.rejects(job({ exit: true }), (e: unknown) => e instanceof Error && !(e instanceof HttpError));
  assert.equal(((await job({ echo: "danach" })) as { echo: string }).echo, "danach");
  // A job that tried to write runs again on the request thread.
  assert.equal(await job({ write: true }, async () => "auf dem Anfrage-Thread"), "auf dem Anfrage-Thread");
});

// A job that uses up its thread's memory (Node ends the thread,
// ERR_WORKER_OUT_OF_MEMORY) is refused with 413 – not an error of the
// server, and not run again on the request thread, whose memory it would
// use up too; the pool carries on with a new thread. Node applies the limit
// only without --max-old-space-size.
test("a job out of memory is refused with 413 and the pool carries on", { skip: [...process.execArgv, process.env.NODE_OPTIONS ?? ""].some((arg) => /max-old-space-size/.test(arg)) && "--max-old-space-size is set" }, async (t) => {
  await pool.resetWorkerPool(fake, { maxOldGenerationSizeMb: 16 });
  process.env.FLOWPLAN_WORKERS = "1";
  t.after(async () => {
    process.env.FLOWPLAN_WORKERS = "2";
    await pool.resetWorkerPool();
  });
  let ranHere = false;
  const here = async () => {
    ranHere = true;
    return "here";
  };
  await assert.rejects(job({ hog: true }, here), (e: unknown) => pool.outOfMemory(e) && (e as InstanceType<typeof HttpError>).status === 413);
  assert.equal(ranHere, false);
  assert.equal(((await job({ echo: "weiter" })) as { echo: string }).echo, "weiter");
});

test("on shutdown waiting jobs are refused with 503, the running one may finish", async (t) => {
  await pool.resetWorkerPool(fake);
  process.env.FLOWPLAN_WORKERS = "1";
  t.after(async () => {
    process.env.FLOWPLAN_WORKERS = "2";
    await pool.resetWorkerPool();
  });
  const running = job({ sleep: 150, echo: "fertig" });
  const waiting = job({ echo: "wartet" });
  await new Promise((resolve) => setTimeout(resolve, 30));
  const stopped = pool.stopWorkers(Date.now() + 5000);
  await assert.rejects(waiting, (e: unknown) => e instanceof HttpError && e.status === 503 && e.message === pool.STOPPING_MESSAGE);
  await assert.rejects(job({ echo: "neu" }), (e: unknown) => e instanceof HttpError && e.status === 503);
  assert.equal(((await running) as { echo: string }).echo, "fertig");
  await stopped;
  assert.equal(pool.workerPoolState().threads, 0);
});

test("without a worker script the jobs run on the request thread", async (t) => {
  await pool.resetWorkerPool(new URL("./helpers/does-not-exist.mjs", import.meta.url));
  t.after(async () => await pool.resetWorkerPool());
  assert.equal(await job({ echo: "x" }, async () => "hier"), "hier");
  assert.equal(pool.workerPoolState().broken, true);
  assert.equal(await job({ echo: "y" }, async () => "wieder hier"), "wieder hier");
  // FLOWPLAN_WORKERS=0: no thread at all.
  await pool.resetWorkerPool(fake);
  process.env.FLOWPLAN_WORKERS = "0";
  try {
    assert.equal(await job({ echo: "z" }, async () => "aus"), "aus");
    assert.equal(pool.workerPoolState().started, 0);
  } finally {
    process.env.FLOWPLAN_WORKERS = "2";
  }
});

// ifFree (#383 wave 3): short work goes to a started, free thread or runs
// here at once – it never waits for a thread to start or behind a job.
test("ifFree: only a started, free thread; otherwise here, and a thread is started while the loop is busy", async (t) => {
  await pool.resetWorkerPool(fake);
  process.env.FLOWPLAN_WORKERS = "1";
  t.after(async () => {
    process.env.FLOWPLAN_WORKERS = "2";
    pool.markLoopBusy(false);
    await pool.resetWorkerPool();
  });
  const quick = (what: object) => pool.offThread("export.docx", [what], async () => "here", { ifFree: true });
  // No thread, the loop idle: here, nothing started.
  pool.markLoopBusy(false);
  assert.equal(await quick({ echo: "a" }), "here");
  assert.equal(pool.workerPoolState().started, 0);
  // The loop busy: still here, and one thread starts (only one at a time).
  pool.markLoopBusy(true);
  assert.equal(await quick({ echo: "b" }), "here");
  assert.equal(await quick({ echo: "c" }), "here");
  assert.equal(pool.workerPoolState().started, 1);
  // Once it is ready, the work goes there.
  for (let i = 0; i < 100 && (await quick({ echo: "d" })) === "here"; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  const before = pool.workerPoolState().completed;
  assert.deepEqual(((await quick({ echo: "e" })) as unknown as { echo: string }).echo, "e");
  assert.equal(pool.workerPoolState().completed, before + 1);
  // The thread busy with another job: here, without waiting for it.
  const long = job({ sleep: 200, echo: "lang" });
  const started = performance.now();
  assert.equal(await quick({ echo: "f" }), "here");
  assert.ok(performance.now() - started < 150);
  assert.equal(((await long) as { echo: string }).echo, "lang");
  // Errors keep their kind; a write runs again here, and so does work
  // whose thread ended.
  await assert.rejects(quick({ http: [403, "Keine Berechtigung."] }), (e: unknown) => e instanceof HttpError && e.status === 403);
  assert.equal(await quick({ write: true }), "here");
  assert.equal(await quick({ exit: true }), "here");
  // While stopping: here rather than 503 (no request is refused for it).
  const stopped = pool.stopWorkers(Date.now());
  assert.equal(await quick({ echo: "g" }), "here");
  await stopped;
});

test("the search gives in a worker thread what it gives on the request thread", async () => {
  const { searchWorkspace, refreshSearchIndex } = await import("../lib/search-index");
  for (let i = 0; i < 5; i++) await write(await page(`Lieferkette ${i}`, "document", root), `<p>Die Lieferkette für Bericht ${i} und Schrauben.</p>`);
  await refreshSearchIndex();
  // A started thread (any job), then the search moves there.
  await exportJira(owner, { pageId: child });
  const search = (person: Identity, query: string, options: Parameters<typeof searchWorkspace>[3] = {}) =>
    pool.offThread("search.workspace", [person, wid, query, { ...options, refresh: false }], () => searchWorkspace(person, wid, query, { ...options, refresh: false }), { ifFree: true });
  for (const [person, query, options] of [
    [owner, "Lieferkette", {}],
    [owner, "Schrauben", { kind: "document" }],
    [owner, "Li", {}],
    [owner, "type:document Bericht", {}],
    [owner, "Lieferkette", { sort: "edited" }],
    [stranger, "Lieferkette", {}],
  ] as [Identity, string, Parameters<typeof searchWorkspace>[3]][]) {
    const here = await inThread(() => searchWorkspace(person, wid, query, options));
    const there = await inWorker(() => search(person, query, options));
    assert.deepEqual(there, here, `${query} ${JSON.stringify(options)}`);
  }
  assert.ok((await searchWorkspace(owner, wid, "Lieferkette")).length >= 5);
});

test("MCP query_database gives in a worker thread what it gives on the request thread", async () => {
  const { queryDatabase } = await import("../lib/mcp");
  const { previewsKept } = await import("../lib/record-previews");
  const schema = await database(table);
  await command(owner, {
    action: "database.update",
    pageId: table,
    version: schema.version,
    fields: schema.fields,
    views: [...schema.views, { id: "big", name: "Groß", type: "table", filters: [{ field: "amount", op: "gt", value: "20" }], sorts: [{ field: "amount", direction: "desc" }] }],
  });
  await exportJira(owner, { pageId: child });
  const query = (person: Identity, args: Parameters<typeof queryDatabase>[1]) =>
    pool.offThread("mcp.query_database", [person, args], () => queryDatabase(person, args), { ifFree: true });
  for (const args of [{ databaseId: table }, { databaseId: table, viewId: "big", limit: 10, offset: 5 }, { databaseId: table, query: "Eintrag 1" }]) {
    const here = await inThread(() => queryDatabase(owner, args));
    const there = await inWorker(() => query(owner, args));
    assert.deepEqual(there, here, JSON.stringify(args));
  }
  assert.ok(((await queryDatabase(owner, { databaseId: table, viewId: "big" })) as { total: number }).total > 0);
  // The previews a search there had to make are kept for the next one.
  const record = ((await command(owner, { action: "row.create", pageId: table, cells: { title: "Walze" } })) as { id: string }).id;
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", record, htmlState("<p>Lagerspiel</p>"), "<p>Lagerspiel</p>", "1");
  assert.equal(((await inWorker(() => query(owner, { databaseId: table, query: "Lagerspiel" }))) as { total: number }).total, 1);
  await previewsKept();
  assert.ok(await one("SELECT 1 FROM row_previews p WHERE row_id=? AND NOT EXISTS(SELECT 1 FROM row_preview_dirty m WHERE m.row_id=p.row_id)", record));
  // No access: the same error from the worker.
  const refusal = async (fn: () => Promise<unknown>) => await fn().then(() => null, (e: unknown) => (e instanceof HttpError ? [e.status, e.message] : String(e)));
  const here = await inThread(() => refusal(() => queryDatabase(stranger, { databaseId: table })));
  assert.ok(here);
  assert.deepEqual(await refusal(() => query(stranger, { databaseId: table })), here);
});

// The page graph and the unlinked mentions read the texts of the whole
// workspace: each person gets exactly what they may see, with a journal's
// PIN and a protected page unlocked or not.
test("the page graph and unlinked mentions give in a worker thread what they give on the request thread", async () => {
  const { pageGraph, unlinkedMentions } = await import("../lib/page-graph");
  const { sessionUnlockKey } = await import("../lib/auth");
  const target = await page("Zahnradwerk");
  const text = `<p>Im Zahnradwerk steht das <a href="/#page=${child}">Kapitel</a>.</p>`;
  const open = await page("Offen"),
    journal = await page("Tagebuch", "journal"),
    guarded = await page("Geschützt");
  const inJournal = await page("Notiz", "document", journal);
  const own = id();
  await run("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id) VALUES(?,?,?,?,?)", own, wid, "Eigenes", "private", owner.id);
  const hidden = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: own, title: "Privat", kind: "document" })) as { id: string }).id;
  for (const pageId of [open, inJournal, guarded, hidden]) await write(pageId, text);
  const record = ((await command(owner, { action: "row.create", pageId: table, cells: { title: "Presse" } })) as { id: string }).id;
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", record, htmlState(text), text, "1");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, stranger.id, "editor");
  const session = { ...owner, unlockKey: sessionUnlockKey("eine-sitzung") } as Identity;
  await command(session, { action: "protection.set", spaceId: space, password: "geheim-123" });
  await command(session, { action: "protection.page", pageId: guarded, protected: true });
  await command(owner, { action: "journal.lock", pageId: journal, pin: "471108" });
  const row = (await one("SELECT * FROM pages WHERE id=?", target)) as never;
  const mentions = (person: Identity) => pool.offThread("page.mentions", [person, row], () => unlinkedMentions(person, row), { ifFree: true });
  const graph = (person: Identity, options: Parameters<typeof pageGraph>[2]) => pool.offThread("page.graph", [person, wid, options], () => pageGraph(person, wid, options), { ifFree: true });
  await exportJira(owner, { pageId: child });

  const seen: string[][] = [];
  const compare = async (person: Identity) => {
    const here = await inThread(() => mentions(person));
    assert.deepEqual(await inWorker(() => mentions(person)), here);
    seen.push(here.map((m) => m.rowId || m.id));
    for (const options of [{}, { relations: true, days: "show" as const }, { linked: true, databases: [table] }]) {
      const graphHere = await inThread(() => graph(person, options));
      assert.ok(graphHere.nodes.length);
      assert.deepEqual(await inWorker(() => graph(person, options)), graphHere, JSON.stringify(options));
    }
  };
  await run("DELETE FROM journal_unlocks WHERE page_id=?", journal);
  await compare(owner);
  await run("INSERT INTO journal_unlocks(page_id,user_id,until) VALUES(?,?,?)", journal, owner.id, Date.now() + 600_000);
  await compare(session);
  await compare(stranger);
  assert.deepEqual(seen.map((ids) => ids.sort()), [[open, hidden, record].sort(), [open, hidden, record, inJournal, guarded].sort(), [open, record].sort()]);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, stranger.id);
});

test("the order of a view compared by computed cells comes from a worker thread, once for its windows", async () => {
  const { windowRows } = await import("../lib/row-window");
  const schema = await database(table);
  await command(owner, {
    action: "database.update",
    pageId: table,
    version: schema.version,
    fields: [...schema.fields, { id: "twice", name: "Doppelt", type: "formula", formula: "Betrag * 2" }],
    views: [...schema.views, { id: "twice", name: "Doppelt", type: "table", filters: [], sorts: [{ field: "twice", direction: "desc" }] }],
  });
  await exportJira(owner, { pageId: child });
  const window = async (offset: number) => (await windowRows(owner, table, { view: "twice", offset, limit: 3 })) as unknown as { total: number; rows: { id: string }[] };
  const here = [await inThread(() => window(0)), await inThread(() => window(3))];
  assert.ok(here[1].rows.length);
  assert.deepEqual(await inWorker(() => window(0)), here[0]);
  assert.deepEqual(await inThread(() => window(3)), here[1]);
});

// #504: one account cannot fill the queue for everyone. Its jobs (running
// or waiting) are capped at MAX_PER_OWNER with 429; others still get in,
// work of the instance (no owner) is not counted, and a job whose request
// was aborted leaves the queue, a running export its thread.
test("one account's jobs are capped; others, the instance and aborted requests", async (t) => {
  await pool.resetWorkerPool(fake);
  process.env.FLOWPLAN_WORKERS = "1";
  t.after(async () => {
    process.env.FLOWPLAN_WORKERS = "2";
    await pool.resetWorkerPool();
  });
  const mine = (what: object, options: { owner?: string; signal?: AbortSignal } = {}) => pool.offThread<unknown>("export.docx", [what], async () => "here", options);
  const flooding = Array.from({ length: pool.MAX_PER_OWNER }, (_, i) => mine({ sleep: 150, echo: i }, { owner: stranger.id }));
  await assert.rejects(mine({ echo: "zu viel" }, { owner: stranger.id }), (e: unknown) => e instanceof HttpError && e.status === 429 && e.message === pool.OWNER_BUSY_MESSAGE);
  // Another account, and the instance's own work, are still accepted.
  const other = mine({ echo: "andere" }, { owner: owner.id });
  const instance = mine({ echo: "Instanz" });
  assert.equal(pool.workerPoolState().queued, pool.MAX_PER_OWNER + 1);
  assert.deepEqual(((await Promise.all([...flooding, other, instance])) as { echo: unknown }[]).map((r) => r.echo), [...Array(pool.MAX_PER_OWNER).keys(), "andere", "Instanz"]);
  // Once done, the account may export again.
  assert.equal(((await mine({ echo: "wieder" }, { owner: stranger.id })) as { echo: string }).echo, "wieder");

  // Aborted while waiting: out of the queue (499), not run, not counted.
  const running = mine({ sleep: 150, echo: "läuft" }, { owner: owner.id });
  const controller = new AbortController();
  const waiting = mine({ echo: "wartet" }, { owner: stranger.id, signal: controller.signal });
  assert.equal(pool.workerPoolState().queued, 1);
  const completed = pool.workerPoolState().completed;
  controller.abort();
  await assert.rejects(waiting, (e: unknown) => e instanceof HttpError && e.status === 499);
  assert.equal(pool.workerPoolState().queued, 0);
  await assert.rejects(mine({ echo: "x" }, { signal: controller.signal }), (e: unknown) => e instanceof HttpError && e.status === 499);
  assert.equal(((await running) as { echo: string }).echo, "läuft");
  assert.equal(pool.workerPoolState().completed, completed + 1);

  // Aborted while it runs: an export ends at once, its thread goes to the
  // next job and its place is free for the person's next try.
  const closed = new AbortController();
  const threads = pool.workerPoolState().started;
  const left = mine({ hang: true }, { owner: stranger.id, signal: closed.signal });
  const next = mine({ echo: "der nächste" }, { owner: stranger.id });
  closed.abort();
  await assert.rejects(left, (e: unknown) => e instanceof HttpError && e.status === 499);
  assert.equal(((await next) as { echo: string }).echo, "der nächste");
  assert.equal(pool.workerPoolState().started, threads + 1);
  // Other work is never cut: it finishes, only nobody waits for it.
  const kept = new AbortController();
  const reading = pool.offThread<unknown>("import.parse", [{ sleep: 50, echo: "gelesen" }], async () => "here", { owner: stranger.id, signal: kept.signal });
  kept.abort();
  assert.equal(((await reading) as { echo: string }).echo, "gelesen");

  // The real exports and imports pass their owner: a flood of one person's
  // Word exports gets 429 while another person's export and the queue stay usable.
  const exports = Array.from({ length: pool.MAX_PER_OWNER }, () => mine({ sleep: 150 }, { owner: owner.id }));
  await assert.rejects(exportDocx(owner, { pageId: root }, { owner: owner.id }), (e: unknown) => e instanceof HttpError && e.status === 429);
  await assert.rejects(parseImportOffThread("notes.md", Buffer.from("# x"), "auto", {}, { owner: owner.id }), (e: unknown) => e instanceof HttpError && e.status === 429);
  await Promise.all(exports);
});

test("the instance's scheduled work waits out a full queue (retryWhenBusy)", async () => {
  let calls = 0;
  const value = await pool.retryWhenBusy(
    async () => {
      if (++calls < 3) throw new HttpError(503, pool.BUSY_MESSAGE);
      return "fertig";
    },
    { delayMs: 5 },
  );
  assert.deepEqual([value, calls], ["fertig", 3]);
  calls = 0;
  await assert.rejects(pool.retryWhenBusy(async () => { calls++; throw new HttpError(503, pool.BUSY_MESSAGE); }, { attempts: 2, delayMs: 5 }), (e: unknown) => e instanceof HttpError && e.status === 503);
  assert.equal(calls, 2);
  // Other errors are not retried.
  calls = 0;
  await assert.rejects(pool.retryWhenBusy(async () => { calls++; throw new HttpError(404, "Seite nicht gefunden."); }, { delayMs: 5 }));
  assert.equal(calls, 1);
});
