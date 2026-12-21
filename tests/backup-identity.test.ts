// Backups and restores carry the database unchanged: every row of every
// table of a restored instance equals the instance at the time of the
// backup, and the state rows the backup code writes itself (run lock, last
// runs, Litestream check, move settings) keep their exact stored text. Pins
// the conversion of modules/admin to the query builder: the copy steps stay
// raw, the rows around them must read and write the same bytes.
import { onPostgres } from "./helpers/backend";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { copyFileSync, createWriteStream, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

const old = mkdtempSync(join(tmpdir(), "flowplan-backup-identity-old-"));
process.env.FLOWPLAN_DATA_DIR = old;
const { all, id, one, reopenDatabase, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { runScheduledBackup, backupRuns } = await import("../modules/admin/scheduled-backup");
const { instanceBackupStream } = await import("../modules/admin/instance-backup");
const { acquireRun, readRun } = await import("../modules/admin/run-lock");
const restore = await import("../modules/admin/setup-restore");
const { firstAccount } = await import("../modules/auth/local-auth");

const oldSchema = process.env.FLOWPLAN_PG_SCHEMA;
after(() => {
  process.env.FLOWPLAN_DATA_DIR = old;
  if (onPostgres) process.env.FLOWPLAN_PG_SCHEMA = oldSchema;
});

// The old instance: an account, a page with text, a file row with bytes-free
// metadata, and settings and state rows of every kind of value.
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `local:${uid}`, "Ana Ümlaut", "ana@example.test");
const owner: Identity = { id: uid, name: "Ana Ümlaut", email: "ana@example.test", groups: [], isAdmin: true, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Alt – ✓");
const page = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: (await bootstrap(owner, wid)).spaces[0].id, title: "Sicherung \"quoted\" 'x' ✓" })).id;
await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", id(), page, "a b.txt", "text/plain", 3, uid);
await run("INSERT INTO instance_settings(key,value) VALUES(?,?)", "identityProbe", JSON.stringify({ text: "ä\n\"x\"", n: 1.5, none: null }));

// Every row of every table, comparable: rows as JSON (bytes as hex), sorted.
async function dump(): Promise<Record<string, string[]>> {
  const tables = onPostgres
    ? await all<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' ORDER BY 1")
    : await all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY 1");
  const out: Record<string, string[]> = {};
  for (const { name } of tables) {
    const rows = await all(`SELECT * FROM "${name.replace(/"/g, '""')}"`);
    out[name] = rows.map((r) => JSON.stringify(r, (_k, v) => (v instanceof Uint8Array ? `hex:${Buffer.from(v).toString("hex")}` : v))).sort();
  }
  return out;
}
const auditRow = z.object({ action: z.string() });
const stateRow = z.object({ key: z.string() });
// The rows the backup run writes after taking its copy.
const AFTER_COPY = new Set(["scheduledBackup", "scheduledBackupRuns"]);
// The restore records itself in the audit log of the restored instance.
const withoutRunState = (d: Record<string, string[]>) => ({
  ...d,
  audit: (d.audit ?? []).filter((r) => !auditRow.parse(JSON.parse(r)).action.startsWith("instance.restore")),
  instance_state: (d.instance_state ?? []).filter((r) => {
    const key = stateRow.parse(JSON.parse(r)).key;
    return !AFTER_COPY.has(key) && !/run|lock/i.test(key);
  }),
});

async function freshInstance() {
  delete process.env.FLOWPLAN_ENCRYPTION_KEY;
  const dir = mkdtempSync(join(tmpdir(), "flowplan-backup-identity-new-"));
  process.env.FLOWPLAN_DATA_DIR = dir;
  if (onPostgres) await (await import("./helpers/postgres-backend")).preparePostgres(process.env.DATABASE_URL!);
  await reopenDatabase();
  assert.equal(await firstAccount(), true);
  return dir;
}
async function backOnOld() {
  process.env.FLOWPLAN_DATA_DIR = old;
  if (onPostgres) process.env.FLOWPLAN_PG_SCHEMA = oldSchema;
  await reopenDatabase();
}

test("the run lock stores its state as the exact JSON it was given", async () => {
  const key = "identityRun";
  const handle = await acquireRun(key, { phase: "x", note: "ä \"q\"" });
  const stored = (await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", key))!.value;
  assert.equal(stored, JSON.stringify(handle.state));
  assert.ok(stored.startsWith(`{"id":"${handle.state.id}",`), "the id comes first");
  await handle.finish(null, { phase: "done" });
  const done = (await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", key))!.value;
  assert.equal(done, JSON.stringify(await readRun(key)));
  assert.deepEqual({ running: JSON.parse(done).running, phase: JSON.parse(done).phase }, { running: false, phase: "done" });
  await run("DELETE FROM instance_state WHERE key=?", key);
});

test("a scheduled backup restores to the same rows; its run is stored as exact JSON", async () => {
  // The first run's state is in the second run's copy.
  const first = await runScheduledBackup(Date.UTC(2026, 10, 6, 2, 0));
  assert.equal(first.error, null);
  assert.equal(
    (await one<{ value: string }>("SELECT value FROM instance_state WHERE key='scheduledBackup'"))!.value,
    JSON.stringify(first),
  );
  assert.equal(
    (await one<{ value: string }>("SELECT value FROM instance_state WHERE key='scheduledBackupRuns'"))!.value,
    JSON.stringify((await backupRuns()).map(({ at, target, name, bytes, error, ms }) => ({ at, target, name, bytes, error, ms }))),
  );
  const result = await runScheduledBackup(Date.UTC(2026, 10, 6, 3, 0));
  assert.equal(result.error, null);
  const before = await dump();
  const keep = mkdtempSync(join(tmpdir(), "flowplan-backup-identity-files-"));
  const file = join(keep, result.name);
  copyFileSync(join(old, "backups", result.name), file);
  // The SQLite copy itself holds exactly the rows of the instance.
  if (!onPostgres) {
    const copy = new DatabaseSync(file, { readOnly: true });
    try {
      const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY 1").all();
      const copied: Record<string, string[]> = {};
      for (const table of tables) {
        const name = z.string().parse(table.name);
        copied[name] = copy.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}"`).all()
          .map((r) => JSON.stringify({ ...r }, (_k, v) => (v instanceof Uint8Array ? `hex:${Buffer.from(v).toString("hex")}` : v)))
          .sort();
      }
      assert.deepEqual(withoutRunState(copied), withoutRunState(before));
    } finally {
      copy.close();
    }
  }
  await freshInstance();
  await restore.restoreUpload(file, "", result.name);
  assert.deepEqual(withoutRunState(await dump()), withoutRunState(before));
  await backOnOld();
});

test("an instance download restores to the same rows", async () => {
  const before = await dump();
  const file = join(mkdtempSync(join(tmpdir(), "flowplan-backup-identity-zip-")), "flowplan-instanz.zip");
  await pipeline(await instanceBackupStream(), createWriteStream(file));
  await freshInstance();
  await restore.restoreUpload(file, "");
  assert.deepEqual(withoutRunState(await dump()), withoutRunState(before));
  await backOnOld();
});
