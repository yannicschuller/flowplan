// Imports and other writers side by side (0.12.3): the Markdown/Notion ZIP
// (POST /api/import/zip, lib/zip-import.ts) is streamed to disk and read
// from there, part ZIPs of a Notion export too, so memory stays flat; and
// every import (lib/zip-import.ts, lib/importers/write.ts) writes in short
// transactions (lib/importers/batches.ts), so a writer of another process
// never runs into SQLite's busy timeout and one of this process waits
// briefly. A failure – or a process that ended – leaves nothing of the
// import behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWriteStream, existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Worker } from "node:worker_threads";
import { ZipFile } from "yazl";
import type { Identity } from "../lib/types";
import { onPostgres, sqliteOnly } from "./helpers/backend";
import { liveMemory } from "./helpers/live-memory";

const dataDir = mkdtempSync(join(tmpdir(), "flowplan-zip-batches-"));
process.env.FLOWPLAN_DATA_DIR = dataDir;
process.env.APP_URL = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { all, one, run, id, transaction } = await import("../lib/db");
const { createSession, cookieName } = await import("../lib/auth");
const { createWorkspace, createPage } = await import("../lib/seed");
const { bootstrap } = await import("../lib/api");
const { writeZip, ARCHIVE_LIMIT } = await import("../lib/archive");
const { importZip, MAX_IMPORT_ROWS } = await import("../lib/zip-import");
const { writeImport } = await import("../lib/importers/write");
const { importRun, sweepAbandonedImports, IMPORT_RUN_STALE_MS } = await import("../lib/importers/batches");
const { uploadsDir } = await import("../lib/storage");
const { cancelJob, jobOutcome, launchJob } = await import("../lib/background-jobs");
const general = await import("../app/api/[...path]/handler");

const APP = "https://flowplan.example.test";
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "batches", "batches@example.test");
const owner = { id: uid, name: "batches", email: "batches@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(owner.id, "Importe nebenher");
const spaces = (await bootstrap(owner, wid)).spaces;
const space = spaces[0].id;
const { token } = await createSession(uid, [], undefined, {}, new Headers());

const zips = mkdtempSync(join(tmpdir(), "flowplan-zip-batches-files-"));
test.after(() => rmSync(zips, { recursive: true, force: true }));
const imports = join(dataDir, "tmp", "imports");
const leftovers = () => (existsSync(imports) ? readdirSync(imports) : []);
const runRecords = async () => (await all<{ key: string }>("SELECT key FROM instance_state WHERE key LIKE 'import-run:%'")).length;
const pagesIn = async (spaceId: string) => Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM pages WHERE space_id=?", spaceId))!.n);

// A ZIP written to disk as a stream.
async function zipOnDisk(name: string, fill: (zip: ZipFile) => void) {
  const zip = new ZipFile();
  const path = join(zips, name);
  const written = pipeline(zip.outputStream, createWriteStream(path));
  fill(zip);
  zip.end();
  await written;
  return path;
}

async function postZip(path: string, fields: Record<string, string>, extraHeaders: Record<string, string> = {}) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  form.set("file", new File([await import("node:fs/promises").then((fs) => fs.readFile(path))], "export.zip", { type: "application/zip" }));
  const probe = new Request(`${APP}/api/import/zip`, { method: "POST", body: form });
  const body = Buffer.from(await probe.arrayBuffer());
  const req = new Request(`${APP}/api/import/zip`, {
    method: "POST",
    body,
    headers: { origin: APP, cookie: `${cookieName}=${token}`, "content-type": probe.headers.get("content-type")!, "content-length": String(body.length), ...extraHeaders },
  });
  const { value, settled } = await inRequestScope(req, () => general.POST(req as never, { params: Promise.resolve({ path: ["import", "zip"] }) }));
  after = settled;
  return value;
}
// What the last request left running after its answer.
let after: Promise<unknown> = Promise.resolve();

test("POST /api/import/zip streams the form to disk, imports from there and leaves no file behind", async () => {
  const path = await zipOnDisk("Notizen.zip", (zip) => {
    zip.addBuffer(Buffer.from("# Start\n\nSiehe [Zweite](Zweite.md).\n"), "Notizen/Start.md");
    zip.addBuffer(Buffer.from("# Zweite\n\nText.\n"), "Notizen/Zweite.md");
  });
  const res = await postZip(path, { workspaceId: wid, spaceId: space });
  assert.equal(res.status, 200, await res.clone().text());
  const result = (await res.json()) as { pages: number; rootIds: string[] };
  assert.equal(result.pages, 2);
  assert.deepEqual(leftovers(), [], "the upload is removed after the import");
  assert.equal(await runRecords(), 0);
  // Above the import limit (FLOWPLAN_IMPORT_MAX_MB): 413, nothing kept.
  process.env.FLOWPLAN_IMPORT_MAX_MB = "1";
  try {
    const big = await zipOnDisk("Groß.zip", (zip) => zip.addBuffer(Buffer.alloc(3 * 1024 * 1024, 7), "Groß/daten.bin", { compress: false }));
    const refused = await postZip(big, { workspaceId: wid, spaceId: space });
    assert.equal(refused.status, 413);
    assert.match(((await refused.json()) as { error: string }).error, /FLOWPLAN_IMPORT_MAX_MB/);
    // Without the declared size the limit holds while the form is read.
    const streamed = await postZip(big, { workspaceId: wid, spaceId: space }, { "content-length": "1000" });
    assert.ok([400, 413].includes(streamed.status), String(streamed.status));
  } finally {
    delete process.env.FLOWPLAN_IMPORT_MAX_MB;
  }
  // Rights are checked before the file is read.
  const denied = await postZip(path, { workspaceId: wid, spaceId: "00000000-0000-4000-8000-000000000000" });
  assert.equal(denied.status, 403);
  assert.deepEqual(leftovers(), []);
});

test("with background=1 the answer is a job: progress, the result once, the same start sent again is the same import", async () => {
  const path = await zipOnDisk("Hintergrund.zip", (zip) => {
    for (let i = 0; i < 40; i++) zip.addBuffer(Buffer.from(`# Notiz ${i}\n\nText.\n`), `Notiz ${i}.md`);
  });
  const before = await pagesIn(space);
  const fields = { workspaceId: wid, spaceId: space, background: "1" };
  const key = { "idempotency-key": "zip-import-0001" };
  const res = await postZip(path, fields, key);
  assert.equal(res.status, 202, await res.clone().text());
  const { job } = (await res.json()) as { job: string };
  const first = after;
  // The connection was lost before the answer arrived: sent again, as another
  // form (its own boundary), it is still the same import.
  const again = await postZip(path, fields, key);
  assert.equal(again.status, 202);
  assert.equal(((await again.json()) as { job: string }).job, job);
  await first;
  const outcome = await jobOutcome(owner, job);
  assert.equal(outcome?.status, "done", JSON.stringify(outcome));
  assert.equal((outcome as { value: { pages: number } }).value.pages, 40);
  assert.equal(await pagesIn(space), before + 40, "imported once");
  assert.equal(await jobOutcome({ id: id() }, job), null, "somebody else's job is unknown");
  assert.deepEqual(leftovers(), [], "the upload is removed after the import");
});

test("a second ZIP import waits for the one that runs; cancelled while it reads, it leaves nothing", async () => {
  const path = await zipOnDisk("Abbruch.zip", (zip) => zip.addBuffer(Buffer.from("# Nie\n"), "Nie.md"));
  const before = await pagesIn(space);
  let begin!: () => void;
  const waiting = new Promise<void>((resolve) => (begin = resolve));
  const job = await launchJob(owner, "import", "Abbruch.zip", async () => (await waiting, importZip(owner, wid, space, { path })), undefined, { cancellable: true });
  const busy = await postZip(path, { workspaceId: wid, spaceId: space, background: "1" });
  assert.equal(busy.status, 409);
  assert.deepEqual(((await busy.json()) as { running: unknown }).running, { job, label: "Abbruch.zip" });
  assert.deepEqual(leftovers(), [], "the refused upload goes at once");
  assert.equal(await cancelJob(owner, job), true);
  begin();
  while ((await jobOutcome(owner, job))?.status === "running") await new Promise((r) => setTimeout(r, 5));
  const outcome = (await jobOutcome(owner, job)) as { status: string; error: { status: number } };
  assert.equal(outcome.status, "failed");
  assert.equal(outcome.error.status, 499);
  assert.equal(await pagesIn(space), before);
  assert.equal(await runRecords(), 0);
});

test("a Notion export of part ZIPs larger than 100 MB imports from disk with flat memory", async () => {
  // Everything on this thread, so the measurement sees it all.
  const count = 30,
    each = 4 * 1024 * 1024;
  const block = Buffer.alloc(1024 * 1024, 0x41);
  const pdf = (i: number) =>
    Readable.from(
      (function* () {
        const header = Buffer.from(`%PDF-1.4\n% ${i}\n`);
        for (let at = 0; at < each; at += block.length) yield at ? Buffer.from(block) : Buffer.concat([header, block.subarray(header.length)]);
      })(),
    );
  const hex = (n: number) => n.toString(16).padStart(32, "0");
  // Two part ZIPs, as Notion splits a large export; attachments stored.
  const parts: string[] = [];
  for (let part = 0; part < 2; part++)
    parts.push(
      await zipOnDisk(`part-${part}.zip`, (zip) => {
        for (let i = part * (count / 2); i < (part + 1) * (count / 2); i++) {
          zip.addBuffer(Buffer.from(`# Seite ${i}\n\nDas [Dokument](Seite%20${i}%20${hex(i)}/Dokument%20${i}.pdf) gehört dazu.\n`), `Export/Seite ${i} ${hex(i)}.md`);
          zip.addReadStream(pdf(i), `Export/Seite ${i} ${hex(i)}/Dokument ${i}.pdf`, { compress: false, size: each });
        }
      }),
    );
  const path = await zipOnDisk("Notion-Export.zip", (zip) => parts.forEach((p, i) => zip.addFile(p, `Export-${hex(99)}-Part-${i + 1}.zip`, { compress: false })));
  assert.ok(statSync(path).size > ARCHIVE_LIMIT, "larger than the in-memory limit");
  const target = (await bootstrap(owner, wid)).spaces[0].id;
  // What the import holds, not garbage the collector has yet to take
  // (tests/helpers/live-memory.ts; without collecting, the figure swung
  // between 50 and 100 MB from run to run while the live memory stayed
  // under 10 MB). Collecting only when the reading rose by 4 MB, not at
  // every sample (the test took 25-55 s on CI): the figure is at most 4 MB
  // below the true peak.
  const memory = liveMemory({ slack: 4 * 1024 * 1024 });
  let result: Awaited<ReturnType<typeof importZip>>;
  let peak = 0;
  try {
    result = await importZip(owner, wid, target, { path });
  } finally {
    peak = memory.stop();
  }
  assert.equal(result.pages, count);
  assert.equal(result.files, count);
  const stored = await all<{ id: string; size: number }>("SELECT f.id,f.size FROM files f JOIN pages p ON p.id=f.page_id WHERE p.workspace_id=? AND f.name LIKE 'Dokument %.pdf'", wid);
  assert.equal(stored.length, count);
  assert.ok(stored.every((f) => f.size === each && statSync(join(uploadsDir(), f.id)).size === each));
  // 120 MB of attachments; what the import held at any time stays far below.
  assert.ok(peak < 32 * 1024 * 1024, `memory grew by ${Math.round(peak / 1024 / 1024)} MB`);
  console.log(`# Notion part ZIPs: ${Math.round(statSync(path).size / 1024 / 1024)} MB imported, memory grew by at most ${Math.round(peak / 1024 / 1024)} MB`);
  assert.deepEqual(leftovers(), [], "the unpacked part ZIPs are removed");
  for (const f of stored) rmSync(join(uploadsDir(), f.id), { force: true });
});

// A writer of another process: its own SQLite connection on the same file
// (busy timeout 5 s, as the server's), a small write every 20 ms until told
// to stop; it reports how long each write waited and what failed.
function otherProcessWriter() {
  const stop = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    `const { DatabaseSync } = require("node:sqlite");
     const { workerData, parentPort } = require("node:worker_threads");
     const db = new DatabaseSync(workerData.path);
     db.exec("PRAGMA busy_timeout=5000");
     const insert = db.prepare("INSERT INTO instance_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
     const waits = [], errors = [];
     for (let i = 0; !Atomics.load(workerData.stop, 0); i++) {
       const start = performance.now();
       try {
         db.exec("BEGIN IMMEDIATE");
         insert.run("other-writer", String(i));
         db.exec("COMMIT");
       } catch (error) {
         errors.push(String(error.message));
         try { db.exec("ROLLBACK"); } catch {}
       }
       waits.push(performance.now() - start);
       Atomics.wait(workerData.stop, 0, 0, 20);
     }
     db.close();
     parentPort.postMessage({ waits, errors });`,
    { eval: true, workerData: { path: join(dataDir, "flowplan.sqlite"), stop } },
  );
  const done = new Promise<{ waits: number[]; errors: string[] }>((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
  });
  return {
    async finish() {
      Atomics.store(stop, 0, 1);
      Atomics.notify(stop, 0);
      return await done;
    },
  };
}
// A writer of this process: a small write every 20 ms, how late it was.
function sameProcessWriter() {
  const waits: number[] = [];
  const errors: string[] = [];
  let running = true;
  const loop = (async () => {
    for (let i = 0; running; i++) {
      const start = performance.now();
      try {
        await run("INSERT INTO instance_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", "same-writer", String(i));
      } catch (error) {
        errors.push(String((error as Error).message));
      }
      waits.push(performance.now() - start);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  })();
  return {
    async finish() {
      running = false;
      await loop;
      return { waits, errors };
    },
  };
}
// Short waits: none over a second – but one, under 3 s: a write every 20 ms
// that waits for the import's lock waits again at its next batch, so an
// import holding the lock for long shows many long waits; a single one is a
// stall of a busy runner (garbage collection, the other test files on four
// cores – once 1066 ms, with p95 1 ms).
const shortWaits = (waits: number[]) => waits.filter((w) => w >= 1000).length <= 1 && Math.max(0, ...waits) < 3000;
const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.95)] ?? 0;
const summary = (name: string, w: { waits: number[]; errors: string[] }) =>
  `${name}: ${w.waits.length} writes, max wait ${Math.round(Math.max(0, ...w.waits))} ms, p95 ${Math.round(p95(w.waits))} ms, ${w.errors.length} failed`;

const markdownZip = (pages: number) =>
  writeZip(
    new Map(
      Array.from({ length: pages }, (_, i) => {
        const folder = `Ordner ${Math.floor(i / 50)}`;
        return [`${folder}/Seite ${i}.md`, Buffer.from(`# Seite ${i}\n\nAbsatz mit **fett** und [Link](Seite%20${(i + 1) % 50 + Math.floor(i / 50) * 50}.md).\n\n- Punkt eins\n- Punkt zwei\n\n## Abschnitt\n\nNoch ein Absatz ${i}.\n`)] as [string, Buffer];
      }),
    ),
  );

// The other process's own connection is SQLite's; on PostgreSQL the writer
// of this process shows the same.
test("a ZIP import of thousands of pages lets other writers in: no busy timeout, short waits", async () => {
  const pages = 3000;
  const path = join(zips, "Viele Seiten.zip");
  writeFileSync(path, await markdownZip(pages));
  const target = (await bootstrap(owner, wid)).spaces[0].id;
  const other = onPostgres ? null : otherProcessWriter();
  const same = sameProcessWriter();
  const start = performance.now();
  const result = await importZip(owner, wid, target, { path });
  const took = performance.now() - start;
  const [theirs, ours] = [await other?.finish(), await same.finish()];
  assert.equal(result.pages, pages);
  console.log(`# ZIP import of ${pages} pages in ${Math.round(took)} ms; ${theirs ? `${summary("other process", theirs)}; ` : ""}${summary("same process", ours)}`);
  assert.deepEqual(ours.errors, []);
  assert.ok(ours.waits.length > 10, "the writer wrote while the import ran");
  assert.ok(shortWaits(ours.waits), summary("same process", ours));
  if (theirs) {
    assert.deepEqual(theirs.errors, [], "no write of the other process failed (database is locked)");
    assert.ok(theirs.waits.length > 10, "the other process wrote while the import ran");
    assert.ok(shortWaits(theirs.waits), summary("other process", theirs));
  }
  assert.equal(await runRecords(), 0);
});

test("imports through writeImport (Obsidian, Confluence, AFFiNE …) write in batches too", { skip: sqliteOnly }, async () => {
  const { vaultZip } = await import("./helpers/obsidian-vault");
  const path = join(zips, "Tresor.zip");
  writeFileSync(path, await vaultZip({ notes: 2000, images: 40 }));
  const target = (await bootstrap(owner, wid)).spaces[0].id;
  const other = otherProcessWriter();
  const start = performance.now();
  const result = await importZip(owner, wid, target, { path });
  const took = performance.now() - start;
  const theirs = await other.finish();
  assert.ok(result.pages >= 2000);
  console.log(`# Obsidian import of ${result.pages} pages in ${Math.round(took)} ms; ${summary("other process", theirs)}`);
  assert.deepEqual(theirs.errors, []);
  assert.ok(shortWaits(theirs.waits), summary("other process", theirs));
  assert.equal(await runRecords(), 0);
});

test("a ZIP import that fails midway leaves no page, record or file of it behind", async () => {
  const target = (await bootstrap(owner, wid)).spaces[0].id;
  const before = await pagesIn(target);
  const filesBefore = readdirSync(uploadsDir()).length;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");
  // Pages and a picture are written first; the table with too many rows
  // fails once its records are read.
  const entries = new Map<string, Buffer>();
  for (let i = 0; i < 300; i++) entries.set(`Seiten/Seite ${i}.md`, Buffer.from(`# Seite ${i}\n\n![Bild](../bild.png)\n`));
  entries.set("bild.png", png);
  entries.set("Zz Tabelle.csv", Buffer.from(["Name", ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `Eintrag ${i}`)].join("\n")));
  const path = join(zips, "Kaputt.zip");
  writeFileSync(path, await writeZip(entries));
  await assert.rejects(importZip(owner, wid, target, { path }), new RegExp(`Maximal ${MAX_IMPORT_ROWS} Einträge`));
  assert.equal(await pagesIn(target), before, "the pages made before the failure are gone");
  assert.equal(await runRecords(), 0);
  // The stored picture goes with its page (removed after the commit).
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(readdirSync(uploadsDir()).length, filesBefore);
});

test("a CSV of the ZIP with more than 5,000 records becomes one database with all of them", async () => {
  const target = (await bootstrap(owner, wid)).spaces[0].id;
  const entries = new Map<string, Buffer>();
  entries.set("Bestellungen.csv", Buffer.from(["Name,Betrag", ...Array.from({ length: 12_000 }, (_, i) => `Bestellung ${i},${i}`)].join("\n")));
  const path = join(zips, "Gross.zip");
  writeFileSync(path, await writeZip(entries));
  await importZip(owner, wid, target, { path });
  const page = (await one<{ id: string }>("SELECT id FROM pages WHERE space_id=? AND title=? AND kind='database'", target, "Bestellungen"))!;
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM rows WHERE page_id=?", page.id))!.n), 12_000);
  assert.equal(await runRecords(), 0);
});

test("writeImport that fails midway deletes what it made", async () => {
  const target = (await bootstrap(owner, wid)).spaces[0].id;
  const before = await pagesIn(target);
  const pages = Array.from({ length: 400 }, (_, i) => ({
    key: `p${i}`,
    parent: i ? "p0" : null,
    title: `Seite ${i}`,
    html: i === 399 ? `<p><img src="fp-import://file/kaputt.png"></p>` : `<p>Text ${i}</p>`,
  }));
  const tree = {
    source: "obsidian" as const,
    title: "Kaputt",
    pages,
    // A file that cannot be read when it is written – after the pages.
    files: new Map([["kaputt.png", { key: "kaputt.png", name: "kaputt.png", mime: "image/png", size: 10, read: () => { throw new Error("Datei weg"); }, head: () => Buffer.from([0x89, 0x50, 0x4e, 0x47]) }]]),
    warnings: [],
  };
  await assert.rejects(writeImport(owner, wid, target, tree), /Datei weg/);
  assert.equal(await pagesIn(target), before);
  assert.equal(await runRecords(), 0);
});

test("an import whose process ended is cleaned up by the sweep; a running one is not", async () => {
  const target = (await bootstrap(owner, wid)).spaces[0].id;
  const before = await pagesIn(target);
  // A run that made pages and then stopped (its process gone).
  const stopped = importRun(owner, wid);
  await stopped.each([0, 1, 2], async (i) => stopped.page(await createPage(wid, target, owner.id, `Halb ${i}`)));
  const running = importRun(owner, wid);
  await running.step(async () => running.page(await createPage(wid, target, owner.id, "Läuft")));
  assert.equal(await pagesIn(target), before + 4);
  const header = (await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", `import-run:${stopped.id}`))!;
  await run("UPDATE instance_state SET value=? WHERE key=?", JSON.stringify({ ...JSON.parse(header.value), at: 0 }), `import-run:${stopped.id}`);
  assert.equal(await sweepAbandonedImports(Date.now()), 1);
  assert.equal(await pagesIn(target), before + 1, "only the stopped run's pages are gone");
  assert.equal(await sweepAbandonedImports(Date.now() + IMPORT_RUN_STALE_MS - 60_000), 0);
  await running.finish(async () => {});
  assert.equal(await runRecords(), 0);
  await stopped.abort();
});

test("inside a transaction of the caller the import is one transaction, as before", async () => {
  const target = (await bootstrap(owner, wid)).spaces[0].id;
  const before = await pagesIn(target);
  const bytes = await writeZip(new Map([["Eins.md", Buffer.from("# Eins\n")], ["Zwei.md", Buffer.from("# Zwei\n")]]));
  await assert.rejects(
    transaction(async () => {
      await importZip(owner, wid, target, bytes);
      assert.equal(await runRecords(), 0, "no record inside the caller's transaction");
      throw new Error("zurück");
    }, owner),
    /zurück/,
  );
  assert.equal(await pagesIn(target), before);
});
