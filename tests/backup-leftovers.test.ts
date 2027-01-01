// A scheduled backup whose process is killed in the middle (out of memory,
// a redeploy) left its copy of the database in <data>/tmp and was started
// again ten minutes later by the restarted process – until a 75 GB disk was
// full of 930 MB copies. Now: the next run sweeps the copies of killed runs,
// a killed run counts as failed (the hour's pause applies), and no copy is
// started without room for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "flowplan-backup-leftovers-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.FLOWPLAN_BACKUP_FORMAT = "sqlite";
delete process.env.S3_ENDPOINT;
delete process.env.S3_BUCKET;
delete process.env.FLOWPLAN_ENCRYPTION_KEY;
const { run, id } = await import("../lib/db");
const { runScheduledBackup, backupDue, backupRuns, ABANDONED } = await import("../lib/scheduled-backup");
const { sweepCopies, sweepTemporary, roomForCopy, copyPath } = await import("../lib/backup-copy");
const { STALE_MS } = await import("../lib/run-lock");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const tmp = join(dir, "tmp");
mkdirSync(tmp, { recursive: true });
const file = (name: string, ageMs = 0) => {
  const path = join(tmp, name);
  writeFileSync(path, "copy");
  const t = (Date.now() - ageMs) / 1000;
  utimesSync(path, t, t);
  return path;
};

test("the next run sweeps the copies of killed runs; another owner's and fresh legacy copies stay", () => {
  const legacyOld = file("backup-c5d830b1-1a6f-4e4e-8b22-cdf403a03713.sqlite", 2 * 3600_000);
  const legacyFresh = file("backup-ca3b39b3-7b8f-4bfb-990a-f407692fb965.sqlite");
  const mine = file("backup-scheduled-0b6a.sqlite");
  const sealedHalf = file("backup-scheduled-0b6a.sqlite.enc");
  const journal = file("backup-scheduled-0b6a.sqlite-journal");
  const sftp = file("backup-sftp-77aa.sqlite");
  const other = file("import-upload.zip", 5 * 3600_000);
  const swept = sweepCopies("scheduled");
  assert.equal(swept.length, 4);
  assert.ok(!existsSync(legacyOld) && !existsSync(mine) && !existsSync(sealedHalf) && !existsSync(journal));
  assert.ok(existsSync(legacyFresh) && existsSync(sftp) && existsSync(other));
  assert.match(copyPath("sftp"), /backup-sftp-[^/]+\.sqlite$/);
});

test("what a killed download, upload or import left goes after a day", () => {
  const day = 25 * 3600_000;
  const uuid = "c5d830b1-1a6f-4e4e-8b22-cdf403a03713";
  const names = [`instance-${uuid}.sqlite`, `instance-${uuid}.sqlite-journal`, `instance-upload-${uuid}.zip`, `instance-upload-${uuid}.zip.plain`, `upload-${uuid}.zip`];
  const old = names.map((name) => file(name, day));
  const folder = join(tmp, `archive-${uuid}`);
  mkdirSync(folder);
  writeFileSync(join(folder, "1"), "unpacked");
  utimesSync(folder, (Date.now() - day) / 1000, (Date.now() - day) / 1000);
  // Under way, or somebody else's.
  const fresh = file(`instance-${uuid.replace("c5", "d5")}.sqlite`);
  const move = file(`move-snapshot-${uuid}.sqlite`, day);
  assert.equal(sweepTemporary().length, 6);
  assert.ok(![...old, folder].some((path) => existsSync(path)));
  assert.ok(existsSync(fresh) && existsSync(move));
});

test("a run removes what killed runs left and its own copy", async () => {
  file("backup-scheduled-dead1.sqlite");
  file("backup-scheduled-dead2.sqlite");
  const folder = join(dir, "backups");
  mkdirSync(folder, { recursive: true });
  // Killed while the copy went to a mounted folder.
  writeFileSync(join(folder, "flowplan-2026-01-02-03-04.sqlite.4711.part"), "half");
  writeFileSync(join(folder, "notes.part"), "somebody's own");
  const result = await runScheduledBackup(Date.now());
  assert.equal(result.error, null);
  assert.deepEqual(readdirSync(tmp).filter((n) => n.startsWith("backup-scheduled-")), []);
  assert.deepEqual(readdirSync(folder).sort(), [result.name, "notes.part"].sort());
});

test("a run whose process was killed counts as failed; the next try waits an hour", async () => {
  const now = Date.now();
  // Last success two days ago: a backup is due.
  await run("DELETE FROM instance_state WHERE key IN ('scheduledBackup','scheduledBackupRuns','scheduledBackupRun')");
  await run("INSERT INTO instance_state(key,value) VALUES('scheduledBackup',?)", JSON.stringify({ at: now - 2 * 86400_000, target: "local", name: "x", bytes: 1, error: null }));
  assert.equal(await backupDue(now), true);
  // A run started ten minutes ago whose heartbeat stopped: the process died.
  const startedAt = now - 10 * 60_000;
  const dead = { id: "dead", running: true, startedAt, heartbeat: startedAt + 30_000, finishedAt: null, error: null, trigger: "backup" };
  await run("INSERT INTO instance_state(key,value) VALUES('scheduledBackupRun',?)", JSON.stringify(dead));
  assert.ok(now - dead.heartbeat > STALE_MS);
  assert.equal(await backupDue(now), false);
  const last = (await backupRuns()).at(-1)!;
  assert.equal(last.at, startedAt);
  assert.equal(last.error, ABANDONED);
  // Recorded once, and due again an hour after the killed run started.
  assert.equal(await backupDue(now + 60_000), false);
  assert.equal((await backupRuns()).filter((r) => r.error === ABANDONED).length, 1);
  assert.equal(await backupDue(startedAt + 3600_000 + 1000), true);
});

test("no copy without room for it: the database's size, twice when sealed, and a margin", () => {
  const gb = 1024 ** 3;
  assert.equal(roomForCopy(gb, false, 2 * gb), true);
  assert.equal(roomForCopy(gb, true, 2 * gb), false);
  assert.equal(roomForCopy(gb, false, gb), false);
  assert.equal(roomForCopy(null, true, 0), true);
  assert.equal(roomForCopy(gb, true, null), true);
});
