// A backup restored on the setup screen replaces the database file while the
// server runs (lib/db.ts reopenDatabase). A worker thread keeps a connection
// of its own: one from before read the replaced file on, and database pages
// were "not found" until the thread ended.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

const folder = () => mkdtempSync(join(tmpdir(), "flowplan-reopened-workers-"));
process.env.FLOWPLAN_DATA_DIR = folder();
process.env.FLOWPLAN_WORKERS = "1";
const { run, id, reopenDatabase } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { bootstrap, command } = await import("../lib/api");
const { openDatabase } = await import("../lib/page-open");
const pool = await import("../lib/worker-pool");

async function databasePage() {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", `${uid}@example.test`);
  const ana = { id: uid, name: "Ana", email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
  const wid = await createWorkspace(uid, "Werkstatt");
  const page = (await command(ana, { action: "page.create", workspaceId: wid, spaceId: (await bootstrap(ana, wid)).spaces[0].id, title: "Projekte", kind: "database" })) as { id: string };
  return () => openDatabase(ana, page.id, false);
}
// Opens the page until a worker thread did it.
async function openedByWorker(open: Awaited<ReturnType<typeof databasePage>>) {
  const before = pool.workerPoolState().completed;
  // A thread loads the whole server's code first: seconds on a loaded machine.
  const until = Date.now() + 60_000;
  while (Date.now() < until && pool.workerPoolState().completed === before) {
    // A busy server: a thread is started for the next time.
    pool.markLoopBusy(true);
    assert.ok(await open(), "the database page is found");
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(pool.workerPoolState().completed > before, "a worker thread opened it");
}

test("after the database is replaced, worker threads read the new one", { skip: !!process.env.DATABASE_URL }, async (t) => {
  t.after(() => pool.stopWorkers());
  await openedByWorker(await databasePage());
  process.env.FLOWPLAN_DATA_DIR = folder();
  await reopenDatabase();
  await openedByWorker(await databasePage());
});
