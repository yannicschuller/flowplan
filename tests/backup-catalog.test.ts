// The kept scheduled backups with "Prüfen" and "Wiederherstellen" (#1390,
// modules/admin/backup-catalog.ts, app/api/admin/backups): the listing of the data
// folder, an S3 bucket (tests/helpers/fake-s3.ts) and an SFTP server
// (tests/helpers/sftp-server.ts); the check of a good, a damaged, an
// encrypted and a newer backup; staging a restore from the data folder and
// from the bucket; names that are not in the listing; admins only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { startFakeS3 } from "./helpers/fake-s3";
import { startSftpServer } from "./helpers/sftp-server";

const dir = mkdtempSync(join(tmpdir(), "flowplan-backup-catalog-"));
process.env.FLOWPLAN_DATA_DIR = dir;
// The portable SQLite copy on PostgreSQL too (pg_dump: tests/pg-backup.test.ts).
process.env.FLOWPLAN_BACKUP_FORMAT = "sqlite";
process.env.APP_URL = "https://flowplan.example.test";
const APP = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { SCHEMA_VERSION, id, run } = await import("../modules/platform/db");
const { createSession, cookieName, adminGroup } = await import("../modules/auth/auth");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { runScheduledBackup } = await import("../modules/admin/scheduled-backup");
const { sealStream } = await import("../modules/platform/encryption");
const { cancelRestore, pendingRestore } = await import("../modules/admin/instance-backup");
const { applyPendingRestore, KEEP_UPLOADS } = await import("../modules/platform/instance-restore-apply");
const catalog = await import("../modules/admin/backup-catalog");
const sftpBackup = await import("../modules/admin/sftp-backup");
const handler = await import("../app/api/admin/backups/handler");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `local:${uid}`, "Ana", "ana@example.test");
await createWorkspace(uid, "Alt");
const AT = Date.UTC(2026, 10, 6, 3, 0);
const made = await runScheduledBackup(AT);
assert.equal(made.error, null);
const NAME = made.name;
const folder = join(dir, "backups");
const tmpLeft = () => (existsSync(join(dir, "tmp")) ? readdirSync(join(dir, "tmp")).filter((n) => n.startsWith("backup-job-")) : []);

async function job(kind: "verify" | "restore", target: "local" | "s3" | "sftp", name: string, confirm?: string) {
  const { done } = await catalog.startBackupJob(uid, { kind, target, name, confirm }, "Meine Instanz");
  await done;
  return (await catalog.backupJobSettled())!;
}

test("the data folder's backups are listed, newest first, with date, size and kind", async () => {
  writeFileSync(join(folder, "notes.txt"), "not a backup");
  const targets = await catalog.listBackups();
  assert.deepEqual(targets.map((x) => x.target), ["local"]);
  const local = targets[0];
  assert.equal(local.error, null);
  assert.equal(local.where.kind, "local");
  assert.deepEqual(local.entries.map((e) => e.name), [NAME]);
  assert.equal(local.entries[0].at, AT);
  assert.equal(local.entries[0].format, "sqlite");
  assert.equal(local.entries[0].encrypted, false);
  assert.ok(local.entries[0].bytes > 0);
});

test("a mounted SMB or NFS share is named", () => {
  const mounts = "/dev/vda / ext4 rw 0 0\n//nas/backups /app/data/backups cifs rw 0 0\nnas:/x /mnt/nfs nfs4 rw 0 0\n";
  assert.equal(catalog.shareOf("/app/data/backups", mounts), "SMB");
  assert.equal(catalog.shareOf("/mnt/nfs/flowplan/backups", mounts), "NFS");
  assert.equal(catalog.shareOf("/app/data", mounts), null);
  assert.equal(catalog.shareOf("/app/data/backups-old", mounts), null);
});

test("verify: a good backup passes, nothing is left in tmp", async () => {
  const result = await job("verify", "local", NAME);
  assert.equal(result.phase, "done", result.error ?? "");
  assert.equal(result.result?.format, "sqlite");
  assert.ok(result.result!.users >= 1);
  assert.ok(result.result!.workspaces >= 1);
  assert.equal(result.result?.schema, SCHEMA_VERSION);
  assert.deepEqual(tmpLeft(), []);
  assert.equal(pendingRestore(), null, "a check stages nothing");
});

test("verify: damaged, foreign and newer backups fail with a clear reason", async () => {
  // Not a database at all.
  writeFileSync(join(folder, "flowplan-2026-11-07-03-00.sqlite"), randomBytes(4096));
  assert.match((await job("verify", "local", "flowplan-2026-11-07-03-00.sqlite")).error!, /keine Flowplan-Sicherung/);
  // A database whose pages were overwritten in the middle.
  const damaged = readFileSync(join(folder, NAME));
  randomBytes(damaged.length - 8192).copy(damaged, 8192);
  writeFileSync(join(folder, "flowplan-2026-11-07-04-00.sqlite"), damaged);
  assert.match((await job("verify", "local", "flowplan-2026-11-07-04-00.sqlite")).error!, /beschädigt|keine gültige Flowplan-Datenbank/);
  // From a newer version.
  const newer = join(folder, "flowplan-2026-11-07-05-00.sqlite");
  copyFileSync(join(folder, NAME), newer);
  const db = new DatabaseSync(newer);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`); // sqlite-only
  db.close();
  assert.match((await job("verify", "local", "flowplan-2026-11-07-05-00.sqlite")).error!, /neueren Flowplan-Version/);
  assert.deepEqual(tmpLeft(), []);
});

test("verify: an encrypted backup needs its key; with it, it passes", async () => {
  const key = randomBytes(32).toString("base64");
  process.env.FLOWPLAN_ENCRYPTION_KEY = key;
  const sealed = join(folder, "flowplan-2026-11-08-03-00.sqlite.enc");
  await pipeline(createReadStream(join(folder, NAME)), sealStream(), createWriteStream(sealed));
  const ok = await job("verify", "local", "flowplan-2026-11-08-03-00.sqlite.enc");
  assert.equal(ok.phase, "done", ok.error ?? "");
  assert.equal(ok.result?.encrypted, true);
  delete process.env.FLOWPLAN_ENCRYPTION_KEY;
  const without = await job("verify", "local", "flowplan-2026-11-08-03-00.sqlite.enc");
  assert.match(without.error!, /Schlüssel ist hier nicht eingerichtet/);
  assert.deepEqual(tmpLeft(), []);
});

test("only names from the listing: paths and unknown names are refused", async () => {
  for (const name of ["../flowplan.sqlite", "flowplan-2026-11-06-03-00.sqlite/../../secrets.key", "/etc/passwd", "flowplan-x.sqlite", ""])
    await assert.rejects(catalog.startBackupJob(uid, { kind: "verify", target: "local", name }, ""), (e: { status?: number }) => e.status === 400);
  await assert.rejects(catalog.startBackupJob(uid, { kind: "verify", target: "local", name: "flowplan-2020-01-01-00-00.sqlite" }, ""), (e: { status?: number }) => e.status === 404);
  // No S3 here: nothing is on that target.
  await assert.rejects(catalog.startBackupJob(uid, { kind: "verify", target: "s3", name: NAME }, ""), (e: { status?: number }) => e.status === 404);
});

test("restore from the data folder: confirmed, staged for the next start, only the database", async () => {
  await assert.rejects(catalog.startBackupJob(uid, { kind: "restore", target: "local", name: NAME, confirm: "ja" }, "Meine Instanz"), /WIEDERHERSTELLEN/);
  assert.equal(catalog.confirmationMatches("Meine Instanz", "Meine Instanz"), true);
  assert.equal(catalog.confirmationMatches("RESTORE", ""), true);
  assert.equal(catalog.confirmationMatches("", ""), false);
  const result = await job("restore", "local", NAME, "WIEDERHERSTELLEN");
  assert.equal(result.phase, "done", result.error ?? "");
  const pending = pendingRestore()!;
  assert.ok(pending, "staged");
  assert.equal(pending.databaseOnly, true);
  assert.equal(pending.createdAt, new Date(AT).toISOString());
  assert.ok(existsSync(join(dir, "restore-pending", KEEP_UPLOADS)));
  assert.ok(existsSync(join(dir, "restore-pending", "flowplan.sqlite")));
  assert.ok(existsSync(join(folder, NAME)), "the backup itself stays");
  assert.deepEqual(tmpLeft(), []);
  // One at a time.
  await assert.rejects(catalog.startBackupJob(uid, { kind: "restore", target: "local", name: NAME, confirm: "WIEDERHERSTELLEN" }, ""), (e: { status?: number }) => e.status === 409);
  cancelRestore();
});

test("a database-only restore keeps the files when it is applied", () => {
  const data = mkdtempSync(join(tmpdir(), "flowplan-backup-catalog-apply-"));
  mkdirSync(join(data, "uploads"));
  writeFileSync(join(data, "uploads", "file1"), "kept");
  writeFileSync(join(data, "flowplan.sqlite"), "old");
  mkdirSync(join(data, "restore-pending"));
  writeFileSync(join(data, "restore-pending", "flowplan.sqlite"), "new");
  writeFileSync(join(data, "restore-pending", KEEP_UPLOADS), "");
  writeFileSync(join(data, "restore-pending", "READY"), "{}");
  const previous = applyPendingRestore(data)!;
  assert.equal(readFileSync(join(data, "flowplan.sqlite"), "utf8"), "new");
  assert.equal(readFileSync(join(previous, "flowplan.sqlite"), "utf8"), "old");
  assert.equal(readFileSync(join(data, "uploads", "file1"), "utf8"), "kept");
  assert.equal(existsSync(join(previous, "uploads")), false);
  // The container's start does the same (docker/entrypoint.sh).
  assert.match(readFileSync("docker/entrypoint.sh", "utf8"), /restore-pending\/KEEP-UPLOADS/);
});

test("S3: the bucket's backups are listed, checked and restored from", async () => {
  const s3 = await startFakeS3();
  Object.assign(process.env, { S3_ENDPOINT: s3.endpoint, S3_BUCKET: "bucket", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret", S3_PREFIX: "flowplan" });
  try {
    const remote = "flowplan-2026-11-09-03-00.sqlite";
    s3.objects.set(`/bucket/flowplan/backups/${remote}`, { body: readFileSync(join(folder, NAME)), at: Date.now() });
    s3.objects.set("/bucket/flowplan/backups/other.txt", { body: Buffer.from("x"), at: Date.now() });
    const targets = await catalog.listBackups();
    const bucket = targets.find((x) => x.target === "s3")!;
    assert.equal(bucket.error, null);
    assert.deepEqual(bucket.entries.map((e) => e.name), [remote]);
    assert.equal(bucket.where.kind === "s3" && bucket.where.folder, "flowplan/backups/");
    // The data folder's own copies stay listed next to it.
    assert.ok(targets.some((x) => x.target === "local"));
    const verified = await job("verify", "s3", remote);
    assert.equal(verified.phase, "done", verified.error ?? "");
    assert.equal(verified.bytesDone, readFileSync(join(folder, NAME)).length);
    const restored = await job("restore", "s3", remote, "Meine Instanz");
    assert.equal(restored.phase, "done", restored.error ?? "");
    assert.equal(pendingRestore()?.createdAt, "2026-11-09T03:00:00.000Z");
    assert.deepEqual(tmpLeft(), []);
    cancelRestore();
    // The bucket away: the target says why.
    s3.down.value = true;
    assert.match((await catalog.listBackups()).find((x) => x.target === "s3")!.error!, /HTTP 503/);
  } finally {
    for (const name of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "S3_PREFIX"]) delete process.env[name];
    await s3.close();
  }
});

test("SFTP: the server's backups are listed and checked", async () => {
  const remote = mkdtempSync(join(tmpdir(), "flowplan-backup-catalog-sftp-"));
  const server = await startSftpServer(remote, { user: "backup", password: "geheim" });
  try {
    await sftpBackup.saveSftpBackup(uid, { enabled: true, host: "127.0.0.1", port: server.port, username: "backup", auth: "password", password: "geheim", directory: "sicherungen", keep: 3, uploads: false });
    const probe = await sftpBackup.testSftpBackup();
    await sftpBackup.trustSftpHostKey(uid, probe.fingerprint);
    mkdirSync(join(remote, "sicherungen"), { recursive: true });
    copyFileSync(join(folder, NAME), join(remote, "sicherungen", "flowplan-2026-11-10-03-00.sqlite"));
    const listing = (await catalog.listBackups()).find((x) => x.target === "sftp")!;
    assert.equal(listing.error, null);
    assert.deepEqual(listing.entries.map((e) => e.name), ["flowplan-2026-11-10-03-00.sqlite"]);
    assert.equal(listing.where.kind === "sftp" && listing.where.keep, 3);
    const verified = await job("verify", "sftp", "flowplan-2026-11-10-03-00.sqlite");
    assert.equal(verified.phase, "done", verified.error ?? "");
    assert.deepEqual(tmpLeft(), []);
  } finally {
    await sftpBackup.removeSftpBackup(uid);
    await server.close();
  }
});

test("the endpoint: administrators in the browser only, with the origin check", async () => {
  const session = async (groups: string[]) => {
    const person = id();
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", person, person, "P", `${person}@example.test`);
    return (await createSession(person, groups, undefined, {}, new Headers())).token;
  };
  const member = await session([]);
  const admin = await session([adminGroup()]);
  const get = async (token: string) => {
    const req = new Request(`${APP}/api/admin/backups`, { headers: { cookie: `${cookieName}=${token}` } });
    return (await inRequestScope(req, () => handler.GET(req))).value;
  };
  const post = async (token: string, body: Record<string, string>, origin: string | null = APP) => {
    const headers = new Headers({ cookie: `${cookieName}=${token}`, "content-type": "application/json" });
    if (origin) headers.set("origin", origin);
    const req = new Request(`${APP}/api/admin/backups`, { method: "POST", body: JSON.stringify(body), headers });
    return (await inRequestScope(req, () => handler.POST(req))).value;
  };
  assert.equal((await get(member)).status, 403);
  const shown = await get(admin);
  assert.equal(shown.status, 200);
  const body = z.looseObject({ targets: z.array(z.looseObject({ target: z.string() })), restart: z.boolean() }).parse(await shown.json());
  assert.ok(body.targets.some((x) => x.target === "local"));
  assert.equal((await post(member, { action: "verify", target: "local", name: NAME })).status, 403);
  assert.equal((await post(admin, { action: "verify", target: "local", name: NAME }, null)).status, 403);
  assert.equal((await post(admin, { action: "verify", target: "local", name: "../../secrets.key" })).status, 400);
  assert.equal((await post(admin, { action: "verify", target: "nas", name: NAME })).status, 400);
  const started = await post(admin, { action: "verify", target: "local", name: NAME });
  assert.equal(started.status, 202);
  await catalog.backupJobSettled();
  // Nothing staged: no restart.
  assert.equal((await post(admin, { action: "restart" })).status, 409);
});

test("Restart now is offered only where something starts the server again", () => {
  assert.equal(catalog.restartAvailable({ KUBERNETES_SERVICE_HOST: "10.0.0.1" }), true);
  assert.equal(catalog.restartAvailable({ KUBERNETES_SERVICE_HOST: "10.0.0.1", FLOWPLAN_CLUSTER: "on" }), false);
  assert.equal(catalog.restartAvailable({ FLOWPLAN_INSTALL_METHOD: "bare metal" }), false);
});

after(() => {
  cancelRestore();
});
