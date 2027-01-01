// lib/db-snapshot.ts and lib/db-restore.ts on both databases: a table
// larger than one batch goes into the backup file and comes back whole
// (Postgres: cursor batches out, a few hundred rows per INSERT in).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tests-"));
const { run, one, id, transaction } = await import("../lib/db");
const { snapshotDatabase } = await import("../lib/db-snapshot");
const { loadSqliteFile } = await import("../lib/db-restore");
const { onPostgres } = await import("./helpers/backend");
const pool = await import("../lib/worker-pool");

const ROWS = 1234;
test("a snapshot holds every row of a table larger than a batch; a restore brings them back", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `local:${uid}`, "Ada", "ada@example.test");
  await transaction(async () => {
    for (let i = 0; i < ROWS; i++) await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", `t${String(i).padStart(5, "0")}`, uid, "[]", Date.now() + i);
  });
  const file = join(process.env.FLOWPLAN_DATA_DIR!, "snapshot.sqlite");
  await snapshotDatabase(file);
  const copy = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal((copy.prepare("SELECT COUNT(*) n FROM sessions").get() as { n: number }).n, ROWS);
    assert.equal((copy.prepare("SELECT name FROM users WHERE id=?").get(uid) as { name: string }).name, "Ada");
  } finally {
    copy.close();
  }
  if (!onPostgres) return;
  // Postgres: the file is loaded into the database again (an instance restore).
  await run("DELETE FROM sessions");
  await loadSqliteFile(file);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM sessions"))!.n), ROWS);
  assert.equal((await one<{ token: string }>("SELECT token FROM sessions ORDER BY token DESC"))!.token, `t${String(ROWS - 1).padStart(5, "0")}`);
});

test("on SQLite a worker thread copies the database, complete and over what a killed copy left", { skip: onPostgres }, async (t) => {
  process.env.FLOWPLAN_WORKERS = "1";
  t.after(async () => {
    delete process.env.FLOWPLAN_WORKERS;
    await pool.resetWorkerPool();
  });
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `local:${uid}`, "Grace", "grace@example.test");
  const file = join(process.env.FLOWPLAN_DATA_DIR!, "thread's copy.sqlite");
  writeFileSync(file, "half a copy");
  writeFileSync(`${file}-journal`, "its journal");
  const before = pool.workerPoolState().completed;
  await snapshotDatabase(file);
  assert.equal(pool.workerPoolState().completed, before + 1, "copied in a worker thread");
  assert.ok(!existsSync(`${file}-journal`));
  const copy = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal((copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, "ok");
    assert.equal((copy.prepare("SELECT name FROM users WHERE id=?").get(uid) as { name: string }).name, "Grace");
  } finally {
    copy.close();
  }
  // It fails as it did here: with the reason, and nothing counts as copied.
  await assert.rejects(snapshotDatabase(join(process.env.FLOWPLAN_DATA_DIR!, "missing", "copy.sqlite")), /unable to open database/);
});
