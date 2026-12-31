// SFTP as a target of the scheduled backup (#128), against an SFTP server
// in this process (tests/helpers/sftp-server.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyPairThatParses, startSftpServer } from "./helpers/sftp-server";

const dir = mkdtempSync(join(tmpdir(), "flowplan-sftp-backup-"));
process.env.FLOWPLAN_DATA_DIR = dir;
// The scheduled backups here are the portable SQLite copy on PostgreSQL too
// (the pg_dump archives: tests/pg-backup.test.ts).
process.env.FLOWPLAN_BACKUP_FORMAT = "sqlite";
const remote = mkdtempSync(join(tmpdir(), "flowplan-sftp-remote-"));
const { one, run, id } = await import("../lib/db");
const backup = await import("../lib/sftp-backup");
const { runScheduledBackup, scheduledBackupStatus } = await import("../lib/scheduled-backup");
const { remoteDirectory, sftpSpace } = await import("../lib/sftp");

let opened: ((path: string) => void) | null = null;
const server = await startSftpServer(remote, { user: "backup", password: "richtig-geheim", onOpen: (path) => opened?.(path) });
after(() => server.close());
const admin = id();
const settings = (extra: Record<string, unknown> = {}) => ({
  enabled: true,
  host: "127.0.0.1",
  port: server.port,
  username: "backup",
  auth: "password",
  password: "richtig-geheim",
  directory: "sicherungen/flowplan",
  keep: 2,
  uploads: true,
  ...extra,
});
const remoteFiles = () => readdirSync(join(remote, "sicherungen/flowplan")).filter((n) => n.startsWith("flowplan-")).sort();
const deletedFiles = () => {
  const trash = join(remote, "sicherungen/flowplan/.deleted/uploads");
  return existsSync(trash) ? readdirSync(trash).sort() : [];
};
const HOUR = 3_600_000;
let deletedLater = "";

test("the password is stored sealed and never shown again", async () => {
  await backup.saveSftpBackup(admin, settings());
  const raw = (await one<{ value: string }>("SELECT value FROM instance_settings WHERE key='sftpBackup'"))!.value;
  assert.ok(!raw.includes("richtig-geheim"));
  const shown = await backup.sftpBackupSettings();
  assert.equal(shown.hasPassword, true);
  assert.ok(!JSON.stringify(shown).includes("richtig-geheim"));
  // Not in the activity log either.
  assert.ok(!JSON.stringify(await one("SELECT detail FROM audit WHERE action='backup.sftp.saved'")).includes("richtig-geheim"));
  // Saving again without a password keeps it.
  await backup.saveSftpBackup(admin, { ...settings(), password: undefined });
  assert.equal((await backup.sftpBackupSettings()).hasPassword, true);
});

test("the host key is confirmed before any credential is sent", async () => {
  const before = server.logins;
  const first = await backup.testSftpBackup();
  assert.equal(first.state, "unknown");
  assert.equal(first.fingerprint, server.hostKey);
  assert.equal(server.logins, before, "no sign-in with an unknown host key");
  // Backups refuse while the key is not confirmed.
  const refused = await backup.runSftpBackup();
  assert.match(refused.error!, /Hostschlüssel/);
  // Only the key the test saw can be confirmed.
  await assert.rejects(async () => await backup.trustSftpHostKey(admin, "SHA256:anders"), /zuerst die Verbindung testen/);
  await backup.trustSftpHostKey(admin, first.fingerprint);
  const ok = await backup.testSftpBackup();
  assert.equal(ok.state, "ok");
  assert.equal(server.logins, before + 1);
  assert.ok(existsSync(join(remote, "sicherungen/flowplan")), "the folder was created");
});

test("backups go to the SFTP server, with the files, keeping the newest N", async () => {
  mkdirSync(join(dir, "uploads"), { recursive: true });
  const kept = id(),
    gone = id();
  writeFileSync(join(dir, "uploads", kept), "Anhang");
  writeFileSync(join(dir, "uploads", gone), "später gelöscht");
  const start = Date.UTC(2026, 10, 6, 3, 0);
  // The scheduled backup sends the same copy to SFTP as well.
  const local = await runScheduledBackup(start);
  assert.equal(local.error, null);
  assert.equal(local.sftp?.error, null);
  assert.equal((await scheduledBackupStatus()).sftp.last?.error, null);
  assert.deepEqual(remoteFiles(), ["flowplan-2026-11-06-03-00.sqlite"]);
  assert.equal(readFileSync(join(remote, "sicherungen/flowplan/uploads", kept), "utf8"), "Anhang");
  // A file deleted here leaves uploads/ there, into .deleted/uploads/.
  rmSync(join(dir, "uploads", gone));
  const second = await backup.runSftpBackup(start + HOUR);
  assert.equal(second.error, null);
  assert.equal(second.removed, 1);
  assert.equal(second.files, 0, "files already there are not sent again");
  await backup.runSftpBackup(start + 2 * HOUR);
  // keep: 2 – the oldest went.
  assert.deepEqual(remoteFiles(), ["flowplan-2026-11-06-04-00.sqlite", "flowplan-2026-11-06-05-00.sqlite"]);
  assert.deepEqual(readdirSync(join(remote, "sicherungen/flowplan/uploads")), [kept]);
  // The copy is a working SQLite database.
  assert.equal(readFileSync(join(remote, "sicherungen/flowplan", remoteFiles()[1])).subarray(0, 15).toString(), "SQLite format 3");
  // The backup of 04:00 still refers to it: kept, with the time of the move.
  assert.deepEqual(deletedFiles(), [`${gone}.${start + HOUR}`]);
  assert.equal(readFileSync(join(remote, "sicherungen/flowplan/.deleted/uploads", `${gone}.${start + HOUR}`), "utf8"), "später gelöscht");
  deletedLater = gone;
});

test("deleted files wait in .deleted/ until no kept backup refers to them", async () => {
  const start = Date.UTC(2026, 10, 6, 3, 0);
  const gone = deletedLater;
  // Back here (e.g. restored from a backup): moved back, not sent again.
  writeFileSync(join(dir, "uploads", gone), "später gelöscht");
  const back = await backup.runSftpBackup(start + 3 * HOUR);
  assert.deepEqual([back.error, back.files, back.removed], [null, 0, 0]);
  assert.equal(readFileSync(join(remote, "sicherungen/flowplan/uploads", gone), "utf8"), "später gelöscht");
  assert.deepEqual(deletedFiles(), []);
  // Deleted again at 07:00: kept while the backups of 06:00 and 07:00 stay.
  rmSync(join(dir, "uploads", gone));
  assert.equal((await backup.runSftpBackup(start + 4 * HOUR)).removed, 1);
  assert.deepEqual(deletedFiles(), [`${gone}.${start + 4 * HOUR}`]);
  // 07:00 and 08:00 kept: the oldest one still has the file.
  const kept = await backup.runSftpBackup(start + 5 * HOUR);
  assert.deepEqual([kept.error, kept.purged], [null, 0]);
  assert.deepEqual(remoteFiles(), ["flowplan-2026-11-06-07-00.sqlite", "flowplan-2026-11-06-08-00.sqlite"]);
  assert.deepEqual(deletedFiles(), [`${gone}.${start + 4 * HOUR}`]);
  // 08:00 and 09:00 kept: both were made after the move – it goes for good.
  const purged = await backup.runSftpBackup(start + 6 * HOUR);
  assert.deepEqual([purged.error, purged.purged], [null, 1]);
  assert.deepEqual(deletedFiles(), []);
  assert.ok(!readdirSync(join(remote, "sicherungen/flowplan/uploads")).includes(gone));
});

test("files the database still lists stay on the server when they are missing here", async () => {
  const start = Date.UTC(2026, 10, 6, 10, 0);
  const { createWorkspace, createPage } = await import("../lib/seed");
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", admin, admin, "Admin", "admin@example.test");
  const workspace = await createWorkspace(admin, "W");
  const page = await createPage(workspace, (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", workspace))!.id, admin, "P");
  const listed = id();
  writeFileSync(join(dir, "uploads", listed), "noch verzeichnet");
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", listed, page, "a.txt", "text/plain", 16, admin);
  assert.equal((await backup.runSftpBackup(start)).files, 1);
  const mirrored = () => readdirSync(join(remote, "sicherungen/flowplan/uploads")).sort();
  const before = mirrored();
  assert.ok(before.includes(listed));
  // The uploads folder is not there (a volume not mounted): the database copy
  // goes up, the mirror is left alone and the run reports it – through as
  // many runs as it takes for deleted copies to be purged.
  renameSync(join(dir, "uploads"), join(dir, "uploads-offline"));
  try {
    for (let hour = 1; hour <= 4; hour++) {
      const result = await backup.runSftpBackup(start + hour * HOUR);
      assert.match(result.error!, /Ordner uploads fehlt/);
      assert.ok(result.bytes > 0, "the database copy was sent");
      assert.deepEqual([result.removed, result.purged], [0, 0]);
    }
  } finally {
    renameSync(join(dir, "uploads-offline"), join(dir, "uploads"));
  }
  assert.deepEqual(mirrored(), before);
  assert.deepEqual(deletedFiles(), []);
  // Only this one file is missing here: its copy there stays as well.
  rmSync(join(dir, "uploads", listed));
  const partial = await backup.runSftpBackup(start + 5 * HOUR);
  assert.deepEqual([partial.error, partial.removed], [null, 0]);
  assert.ok(mirrored().includes(listed));
  // Deleted for real (the row is gone): moved to .deleted/ as before.
  await run("DELETE FROM files WHERE id=?", listed);
  assert.equal((await backup.runSftpBackup(start + 6 * HOUR)).removed, 1);
  assert.deepEqual(deletedFiles(), [`${listed}.${start + 6 * HOUR}`]);
  // Listed again (a database restored without its files): the copy there
  // is not purged, however old the kept backups make it.
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", listed, page, "a.txt", "text/plain", 16, admin);
  for (let hour = 7; hour <= 9; hour++) assert.equal((await backup.runSftpBackup(start + hour * HOUR)).purged, 0);
  assert.deepEqual(deletedFiles(), [`${listed}.${start + 6 * HOUR}`]);
  await run("DELETE FROM files WHERE id=?", listed);
});

test("a file deleted for good while the files are mirrored is left out; one that is only missing stops the run", async () => {
  const start = Date.UTC(2026, 10, 7, 3, 0);
  const pair = [id(), id()];
  const upload = () => pair.forEach((name) => writeFileSync(join(dir, "uploads", name), "Anhang"));
  const there = () => readdirSync(join(remote, "sicherungen/flowplan/uploads")).filter((n) => pair.some((name) => n.startsWith(name)));
  // As soon as one of the two is on its way, the other one is gone.
  const deleteOther = () => {
    opened = (path) => {
      const at = pair.findIndex((name) => path.includes(name));
      if (at < 0) return;
      opened = null;
      rmSync(join(dir, "uploads", pair[1 - at]));
    };
  };
  upload();
  deleteOther();
  const result = await backup.runSftpBackup(start);
  assert.deepEqual([result.error, result.files], [null, 1]);
  assert.equal(there().length, 1);
  assert.ok(!there()[0].endsWith(".part"));
  // Still a file of the database: its place is empty, not its content gone.
  const page = (await one<{ id: string }>("SELECT id FROM pages LIMIT 1"))!.id;
  for (const name of there()) rmSync(join(remote, "sicherungen/flowplan/uploads", name));
  for (const name of pair) await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", name, page, "a.txt", "text/plain", 6, admin);
  upload();
  deleteOther();
  assert.match((await backup.runSftpBackup(start + HOUR)).error!, /Ordner uploads fehlt/);
  for (const name of pair) {
    await run("DELETE FROM files WHERE id=?", name);
    rmSync(join(dir, "uploads", name), { force: true });
  }
});

test("a changed host key stops the backups until it is confirmed again", async () => {
  const stored = JSON.parse((await one<{ value: string }>("SELECT value FROM instance_settings WHERE key='sftpBackup'"))!.value);
  await run("UPDATE instance_settings SET value=? WHERE key='sftpBackup'", JSON.stringify({ ...stored, hostKey: "SHA256:frueher" }));
  const before = server.logins;
  const result = await backup.runSftpBackup(Date.UTC(2026, 10, 7, 3, 0));
  assert.match(result.error!, /Hostschlüssel.*geändert/);
  // The scheduled run says so too: its own copy is made, the SFTP one is not.
  const scheduled = await runScheduledBackup(Date.UTC(2026, 10, 7, 3, 30));
  assert.equal(scheduled.error, null);
  assert.match(scheduled.sftp!.error!, /Hostschlüssel.*geändert/);
  assert.equal(server.logins, before, "nothing was sent to the changed server");
  assert.equal(remoteFiles().length, 2);
  const seen = await backup.testSftpBackup();
  assert.deepEqual([seen.state, seen.expected, seen.fingerprint], ["changed", "SHA256:frueher", server.hostKey]);
  await backup.trustSftpHostKey(admin, seen.fingerprint);
  assert.equal((await backup.testSftpBackup()).state, "ok");
});

test("a wrong password is reported, not retried with something else", async () => {
  await backup.saveSftpBackup(admin, settings({ password: "falsch" }));
  await assert.rejects(backup.testSftpBackup(), /Anmeldung am SFTP-Server fehlgeschlagen/);
  const result = await backup.runSftpBackup();
  assert.match(result.error!, /Anmeldung am SFTP-Server fehlgeschlagen/);
  assert.ok(!result.error!.includes("falsch"));
  await backup.saveSftpBackup(admin, settings());
});

test("sign-in with a private key and passphrase", async () => {
  const keys = keyPairThatParses({ passphrase: "schluessel-satz", cipher: "aes256-ctr", rounds: 16 });
  const keyRemote = mkdtempSync(join(tmpdir(), "flowplan-sftp-key-"));
  const keyServer = await startSftpServer(keyRemote, { user: "schluessel", publicKey: keys.public });
  try {
    await backup.saveSftpBackup(admin, settings({ port: keyServer.port, username: "schluessel", auth: "key", password: "", privateKey: keys.private, passphrase: "schluessel-satz", directory: "/" }));
    // Another port: the host key is confirmed anew.
    assert.equal((await backup.sftpBackupSettings()).hostKey, null);
    const seen = await backup.testSftpBackup();
    await backup.trustSftpHostKey(admin, seen.fingerprint);
    const result = await backup.runSftpBackup(Date.UTC(2026, 10, 8, 3, 0));
    assert.equal(result.error, null);
    assert.ok(existsSync(join(keyRemote, "flowplan-2026-11-08-03-00.sqlite")));
    // A wrong passphrase is a readable error.
    await backup.saveSftpBackup(admin, settings({ port: keyServer.port, username: "schluessel", auth: "key", passphrase: "falsch", directory: "/" }));
    await assert.rejects(backup.testSftpBackup(), /private Schlüssel kann nicht gelesen werden/);
  } finally {
    await keyServer.close();
  }
});


// One run at a time (lib/run-lock.ts), with its progress for the page.
const RUN_KEY = "sftpBackupRun";
const foreignRun = (heartbeat: number) =>
  run(
    "INSERT INTO instance_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    RUN_KEY,
    JSON.stringify({ id: "andere-instanz", running: true, startedAt: heartbeat, heartbeat, finishedAt: null, error: null, trigger: "manual", phase: "upload" }),
  );

test("“Back up now” runs in the background, one at a time, and reports its progress", async () => {
  // Back to the password server of the first tests.
  await backup.saveSftpBackup(admin, settings());
  await backup.trustSftpHostKey(admin, (await backup.testSftpBackup()).fingerprint);
  // A new file, so there is something to mirror.
  const fresh = id();
  writeFileSync(join(dir, "uploads", fresh), "neu und noch nicht dort");
  const started = await backup.startSftpBackup(Date.UTC(2026, 10, 9, 3, 0));
  assert.equal(started.run.running, true);
  assert.equal(started.run.phase, "prepare");
  assert.equal((await backup.sftpBackupStatus()).run?.running, true, "the run is visible to every instance");
  // A second start while it runs: refused with 409, nothing started.
  await assert.rejects(
    backup.startSftpBackup(),
    (error: { status?: number; message?: string }) => error.status === 409 && error.message === "Eine Sicherung läuft schon.",
  );
  const result = await started.done;
  assert.equal(result.error, null);
  assert.equal(result.files, 1);
  const done = (await backup.sftpBackupStatus()).run!;
  assert.equal(done.running, false);
  assert.equal(done.error, null);
  assert.ok(done.finishedAt! >= done.startedAt);
  assert.equal(done.name, result.name);
  assert.ok(done.bytesTotal > 0 && done.bytesDone === done.bytesTotal, "the database went over in full");
  assert.deepEqual([done.filesDone, done.filesTotal], [1, 1]);
  assert.deepEqual([done.fileBytesDone, done.fileBytesTotal], [23, 23]);
  // Over: the next one may start.
  assert.equal((await backup.runSftpBackup(Date.UTC(2026, 10, 9, 4, 0))).error, null);
});

test("a run of another instance blocks; one without a heartbeat is taken over", async () => {
  const now = Date.now();
  await foreignRun(now);
  await assert.rejects(backup.startSftpBackup(), /Eine Sicherung läuft schon/);
  assert.equal((await backup.sftpBackupStatus()).run?.id, "andere-instanz");
  // No heartbeat for over two minutes: crashed – it reads as ended …
  await foreignRun(now - 3 * 60_000);
  const stale = (await backup.sftpBackupStatus()).run!;
  assert.equal(stale.running, false);
  assert.match(stale.error!, /keine Rückmeldung/);
  // … and the next run takes over.
  const result = await backup.runSftpBackup(Date.UTC(2026, 10, 9, 5, 0));
  assert.equal(result.error, null);
  const after = (await backup.sftpBackupStatus()).run!;
  assert.notEqual(after.id, "andere-instanz");
  assert.equal(after.running, false);
});

test("the scheduled backup skips the SFTP target while a run is going on there", async () => {
  const last = (await backup.sftpBackupStatus()).last;
  const files = remoteFiles();
  await foreignRun(Date.now());
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
  try {
    const local = await runScheduledBackup(Date.UTC(2026, 10, 9, 6, 0));
    assert.equal(local.error, null, "the database backup itself is done");
  } finally {
    console.warn = warn;
  }
  assert.ok(warned.some((w) => /SFTP backup skipped/.test(w)), "the skip is logged");
  assert.deepEqual((await backup.sftpBackupStatus()).last, last, "the SFTP target was left alone");
  assert.deepEqual(remoteFiles(), files);
  await run("DELETE FROM instance_state WHERE key=?", RUN_KEY);
});

test("the scheduled database backup runs one at a time as well", async () => {
  const both = await Promise.allSettled([runScheduledBackup(Date.UTC(2026, 10, 9, 7, 0)), runScheduledBackup(Date.UTC(2026, 10, 9, 7, 1))]);
  const refused = both.filter((r) => r.status === "rejected");
  assert.equal(refused.length, 1);
  assert.equal((refused[0] as PromiseRejectedResult).reason.status, 409);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
  // A run of another instance (cluster) blocks too, a stale one does not.
  const busy = (heartbeat: number) =>
    run(
      "INSERT INTO instance_state(key,value) VALUES('scheduledBackupRun',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      JSON.stringify({ id: "andere-instanz", running: true, startedAt: heartbeat, heartbeat, finishedAt: null, error: null, trigger: "backup" }),
    );
  await busy(Date.now());
  await assert.rejects(runScheduledBackup(Date.UTC(2026, 10, 9, 8, 0)), /Eine Sicherung läuft schon/);
  await busy(Date.now() - 3 * 60_000);
  assert.equal((await runScheduledBackup(Date.UTC(2026, 10, 9, 8, 0))).error, null);
});

test("the space on the target: statvfs where offered, else what the backups take", async () => {
  const space = (await backup.sftpBackupStatus()).space!;
  // The test server offers no statvfs: only the folder.
  assert.equal(space.total, null);
  assert.equal(space.free, null);
  assert.ok(space.folder > 0);
  assert.equal(space.error, null);
  const again = await backup.refreshSftpSpace();
  assert.ok(again.at >= space.at);
  // A server that offers it: blocks × fragment size.
  const fake = {
    ext_openssh_statvfs: (_: string, cb: (e: Error | undefined, info: Record<string, number>) => void) =>
      cb(undefined, { f_bsize: 4096, f_frsize: 4096, f_blocks: 1000, f_bfree: 400, f_bavail: 300 }),
  };
  assert.deepEqual(await sftpSpace(fake as never, "."), { total: 4096_000, free: 1_228_800, used: 2_457_600 });
  const without = {
    ext_openssh_statvfs: () => {
      throw new Error("Server does not support this extended request");
    },
  };
  assert.equal(await sftpSpace(without as never, "."), null);
});

test("folders on the server cannot leave the login folder by ..", async () => {
  assert.throws(() => remoteDirectory("../etc"), /Ungültiger Ordner/);
  assert.throws(() => remoteDirectory("backups/../../x"), /Ungültiger Ordner/);
  assert.throws(() => remoteDirectory("a\nb"), /Ungültiger Ordner/);
  assert.equal(remoteDirectory("/srv/backups/"), "/srv/backups");
  assert.equal(remoteDirectory(""), ".");
  await assert.rejects(async () => await backup.saveSftpBackup(admin, settings({ host: "ssh://example.org" })), /Ungültiger SFTP-Server/);
});
