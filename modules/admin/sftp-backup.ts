// SFTP as a target of the scheduled backup (#128), set up in Administration
// → Speicher & Sicherung. Every scheduled (or "Back up now") copy of the
// database – encrypted with FLOWPLAN_ENCRYPTION_KEY like the copies in S3
// and the data folder – goes to <folder>/flowplan-….sqlite[.enc]; the
// newest N are kept. With "files" on, <folder>/uploads/ mirrors the uploads
// (each encrypted on its own with the key). Files deleted here are moved to
// <folder>/.deleted/uploads/ and removed only once no kept backup refers to
// them any more (modules/platform/deleted-uploads.ts), so database and files of every kept
// backup can be restored on a new instance (modules/admin/setup-restore.ts).
//
// Stored in instance_settings under "sftpBackup"; password, private key
// and passphrase sealed with the key for stored secrets (modules/platform/secret-box.ts),
// never shown again or logged. Host key: trust on first use – "Test
// connection" shows the fingerprint, the admin confirms it; a changed key
// stops every backup until it is confirmed again.
//
// One run at a time (modules/admin/run-lock.ts): "Back up now" starts it in the
// background and the page follows its progress (sftpBackupStatus().run); a
// scheduled run while one is going on is skipped. The space on the target
// is read on "Test connection", after each run and on request.
import { errorMessage } from "@/modules/platform/error-message";
import { createReadStream, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { eq, inArray, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { instanceStateTable } from "@/modules/platform/db-schema/instance-state";
import { HttpError } from "@/modules/platform/http-error";
import { openSecret, sealSecret } from "@/modules/platform/secret-box";
import { encryptionEnabled, sealStream } from "@/modules/platform/encryption";
import { BACKUP_FILE, beyondKeep, copyPath, databaseCopy, sweepCopies } from "./backup-copy";
import { DELETED_UPLOADS, deletedName, newestDeleted, oldestBackup, parseDeleted, purgeable, type DeletedCopy } from "@/modules/platform/deleted-uploads";
import {
  HostKeyError,
  connectSftp,
  remoteDirectory,
  remotePath,
  sftpHost,
  sftpList,
  sftpMkdirs,
  sftpReplace,
  sftpSpace,
  sftpUnlink,
  sftpUpload,
  type SftpLogin,
  type SftpSession,
} from "./sftp";
import { localCacheMode, localUploadNames, withUploadFile } from "@/modules/platform/storage";
import { acquireRun, readRun, RunBusyError, type RunHandle, type RunState } from "./run-lock";

const SETTING = "sftpBackup";
const LAST = "sftpBackup";
const SEEN = "sftpBackupSeen";
// The run going on or the last one, with its progress (modules/admin/run-lock.ts).
const RUN = "sftpBackupRun";
// The space on the target, as last read.
const SPACE = "sftpBackupSpace";
const UPLOAD = /^[A-Za-z0-9_-]{1,100}$/;
const dataDir = () => resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data");

type Stored = {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  auth: "password" | "key";
  password: string;
  privateKey: string;
  passphrase: string;
  directory: string;
  keep: number;
  uploads: boolean;
  hostKey: string | null;
};
// removed: moved to .deleted/uploads/; purged: removed from there for good.
export type SftpRun = { at: number; name: string; bytes: number; files: number; removed: number; purged?: number; error: string | null };
// prepare: the copy of the database; upload: it goes to the server;
// cleanup: old backups go, deleted files move to .deleted/; files: the
// uploads are mirrored.
export type SftpPhase = "prepare" | "upload" | "cleanup" | "files";
export type SftpProgress = {
  trigger: "manual" | "scheduled";
  phase: SftpPhase;
  name: string;
  bytesDone: number;
  bytesTotal: number;
  filesDone: number;
  filesTotal: number;
  fileBytesDone: number;
  // Unknown in cache mode (the files are partly in the bucket only).
  fileBytesTotal: number | null;
};
export type SftpRunState = RunState<SftpProgress>;
// total/free/used: the file system (statvfs), null when the server does not
// say; folder: what Flowplan's backups take in the folder.
export type SftpSpace = { at: number; total: number | null; free: number | null; used: number | null; folder: number; error: string | null };
type Report = (patch: Partial<SftpProgress>, now?: boolean) => void;
const BUSY = "Eine Sicherung läuft schon.";

// The two key-value tables (same columns).
type SeenHost = { host: string; port: number; fingerprint: string; at: number };
const KEY_VALUE = { instance_settings: instanceSettingsTable, instance_state: instanceStateTable } as const;
async function readJson<T>(table: "instance_settings" | "instance_state", key: string): Promise<T | null> {
  const t = KEY_VALUE[table];
  const [row] = await orm.select({ value: t.value }).from(t).where(eq(t.key, key)).limit(1);
  try {
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}
async function writeJson(table: "instance_settings" | "instance_state", key: string, value: Stored | SeenHost | SftpRun | SftpSpace) {
  const t = KEY_VALUE[table];
  await orm
    .insert(t)
    .values({ key, value: JSON.stringify(value) })
    .onConflictDoUpdate({ target: t.key, set: { value: sql`excluded.value` } });
}
const stored = async () => await readJson<Stored>("instance_settings", SETTING);
const AAD = { password: "sftp-backup:password", privateKey: "sftp-backup:private-key", passphrase: "sftp-backup:passphrase" } as const;

export async function sftpBackupActive() {
  const s = await stored();
  return !!s?.enabled && !!s.host;
}

function login(s: Stored): SftpLogin {
  const open = (value: string, aad: string) => {
    if (!value) return "";
    try {
      return openSecret(value, aad);
    } catch {
      throw new HttpError(409, "Die gespeicherten SFTP-Zugangsdaten lassen sich nicht entschlüsseln – bitte neu eingeben.");
    }
  };
  return {
    host: s.host,
    port: s.port,
    username: s.username,
    ...(s.auth === "key"
      ? { privateKey: open(s.privateKey, AAD.privateKey), passphrase: open(s.passphrase, AAD.passphrase) || undefined }
      : { password: open(s.password, AAD.password) }),
  };
}

// For the admin page: everything but the secrets.
export async function sftpBackupSettings() {
  const s = await stored();
  return {
    enabled: !!s?.enabled,
    host: s?.host || "",
    port: s?.port || 22,
    username: s?.username || "",
    auth: s?.auth || ("password" as const),
    hasPassword: !!s?.password,
    hasPrivateKey: !!s?.privateKey,
    hasPassphrase: !!s?.passphrase,
    directory: s?.directory || "flowplan-backups",
    keep: s?.keep || 14,
    uploads: s?.uploads ?? true,
    hostKey: s?.hostKey || null,
  };
}
export async function sftpBackupStatus() {
  const s = await stored();
  return {
    enabled: !!s?.enabled && !!s.host,
    hostKey: s?.hostKey || null,
    last: await readJson<SftpRun>("instance_state", LAST),
    run: await readRun<SftpProgress>(RUN),
    space: await readJson<SftpSpace>("instance_state", SPACE),
  };
}

// A secret field: left out keeps the stored one, "" removes it.
const secret = z.string().max(20_000).optional();
const settingsSchema = z.object({
  enabled: z.boolean(),
  host: z.string().max(260),
  port: z.number().int().min(1).max(65535).default(22),
  username: z.string().trim().min(1).max(200),
  auth: z.enum(["password", "key"]),
  password: secret,
  privateKey: secret,
  passphrase: secret,
  directory: z.string().max(500).default("flowplan-backups"),
  keep: z.number().int().min(1).max(365).default(14),
  uploads: z.boolean().default(true),
});
// The options without the secrets: what the instance settings file carries
// (modules/admin-console/settings-file.ts) – the secrets only as whether one is set.
export const sftpOptionsSchema = settingsSchema.omit({ password: true, privateKey: true, passphrase: true });
export async function saveSftpBackup(actor: string, input: Parameters<typeof settingsSchema.safeParse>[0]) {
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "Bitte Server, Benutzer und Anmeldung des SFTP-Ziels angeben.");
  const b = parsed.data;
  const host = sftpHost(b.host);
  const directory = remoteDirectory(b.directory);
  const before = await stored();
  const keep = (value: string | undefined, old: string | undefined, aad: string) =>
    value === undefined ? old || "" : value ? sealSecret(value, aad) : "";
  if (b.privateKey && !/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(b.privateKey))
    throw new HttpError(400, "Der private Schlüssel kann nicht gelesen werden (Format oder Passphrase).");
  // Another server (or port) has another host key: it is confirmed anew.
  const sameServer = before && before.host === host && before.port === b.port;
  const next: Stored = {
    enabled: b.enabled,
    host,
    port: b.port,
    username: b.username,
    auth: b.auth,
    password: keep(b.password, before?.password, AAD.password),
    privateKey: keep(b.privateKey, before?.privateKey, AAD.privateKey),
    passphrase: keep(b.passphrase, before?.passphrase, AAD.passphrase),
    directory,
    keep: b.keep,
    uploads: b.uploads,
    hostKey: sameServer ? before.hostKey : null,
  };
  if (next.auth === "password" && !next.password) throw new HttpError(400, "Bitte das Passwort für den SFTP-Server angeben.");
  if (next.auth === "key" && !next.privateKey) throw new HttpError(400, "Bitte den privaten Schlüssel für den SFTP-Server angeben.");
  await writeJson("instance_settings", SETTING, next);
  // Never the secrets, only what changed about them.
  await audit(actor, "backup.sftp.saved", "", JSON.stringify({ host, port: b.port, username: b.username, auth: b.auth, directory, enabled: b.enabled }));
  return await sftpBackupSettings();
}
export async function removeSftpBackup(actor: string) {
  await orm.delete(instanceSettingsTable).where(eq(instanceSettingsTable.key, SETTING));
  await orm.delete(instanceStateTable).where(inArray(instanceStateTable.key, [LAST, SEEN, SPACE]));
  await audit(actor, "backup.sftp.removed", "");
  return await sftpBackupSettings();
}

async function remember(s: Stored, fingerprint: string) {
  await writeJson("instance_state", SEEN, { host: s.host, port: s.port, fingerprint, at: Date.now() });
}

// "Test connection": learns the host key without sending credentials while
// it is unknown or changed; with the confirmed key it signs in, creates the
// folder and writes (and removes) a test file.
export async function testSftpBackup() {
  const s = await stored();
  if (!s?.host) throw new HttpError(400, "Zuerst das SFTP-Ziel speichern.");
  let session: SftpSession;
  try {
    session = await connectSftp(login(s), s.hostKey);
  } catch (error) {
    if (error instanceof HostKeyError) {
      await remember(s, error.fingerprint);
      return { state: error.expected ? ("changed" as const) : ("unknown" as const), fingerprint: error.fingerprint, expected: error.expected, backups: 0 };
    }
    throw error;
  }
  try {
    await sftpMkdirs(session.sftp, s.directory);
    const probe = remotePath(s.directory, `.flowplan-test-${Date.now()}`);
    await new Promise<void>((done, fail) => session.sftp.writeFile(probe, "flowplan", (e) => (e ? fail(e) : done())));
    await sftpUnlink(session.sftp, probe);
    const backups = (await sftpList(session.sftp, s.directory)).filter((e) => BACKUP_FILE.test(e.filename)).length;
    await measure(session, s.directory);
    return { state: "ok" as const, fingerprint: session.fingerprint, expected: s.hostKey, backups };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Der Ordner auf dem SFTP-Server ist nicht beschreibbar.");
  } finally {
    session.end();
  }
}

// Confirms the host key the last test saw for this server.
const hostFingerprint = z.string();
export async function trustSftpHostKey(actor: string, input: Parameters<typeof hostFingerprint.safeParse>[0]) {
  const s = await stored();
  const seen = await readJson<SeenHost>("instance_state", SEEN);
  const fingerprint = hostFingerprint.safeParse(input).data;
  if (!s || fingerprint === undefined || !seen || seen.host !== s.host || seen.port !== s.port || seen.fingerprint !== fingerprint || Date.now() - seen.at > 3_600_000)
    throw new HttpError(409, "Bitte zuerst die Verbindung testen und dann den angezeigten Hostschlüssel bestätigen.");
  await writeJson("instance_settings", SETTING, { ...s, hostKey: fingerprint });
  await audit(actor, s.hostKey ? "backup.sftp.hostkey-changed" : "backup.sftp.hostkey-trusted", "", JSON.stringify({ host: s.host, port: s.port, fingerprint, previous: s.hostKey }));
  return await sftpBackupSettings();
}

// Uploads missing files to <folder>/uploads/. What is gone here is moved to
// <folder>/.deleted/uploads/ (modules/platform/deleted-uploads.ts) and removed from there
// only once it was moved before the oldest kept backup (`oldest`); a file
// that comes back here is moved back instead of uploaded again. A file the
// files table still lists is never moved or removed there, even when it is
// missing here (an uploads folder not mounted, a lost volume).
async function mirrorUploads(session: SftpSession, folder: string, now: number, oldest: number | null, report: Report) {
  const local = resolve(dataDir(), "uploads");
  // Cache mode (cluster, S3_LOCAL_CACHE): the folder holds only part of the
  // files – the ones confirmed in the bucket count as here; those the target
  // lacks are read from the bucket below, without filling the cache.
  const cached = localCacheMode();
  const mine = cached ? await localUploadNames() : existsSync(local) ? readdirSync(local).filter((n) => UPLOAD.test(n)) : [];
  const listed = new Set((await orm.select({ id: filesTable.id }).from(filesTable)).map((r) => String(r.id)));
  if (!mine.length && listed.size)
    return { files: 0, removed: 0, purged: 0, error: "Dateien nicht gespiegelt: Der Ordner uploads fehlt oder ist leer, obwohl die Datenbank Dateien verzeichnet." };
  const remoteDir = remotePath(folder, "uploads");
  const trashDir = remotePath(folder, DELETED_UPLOADS);
  await sftpMkdirs(session.sftp, remoteDir);
  const theirs = new Set<string>();
  for (const entry of await sftpList(session.sftp, remoteDir)) {
    if (UPLOAD.test(entry.filename)) theirs.add(entry.filename);
    // Left over from an interrupted run.
    else if (/^[A-Za-z0-9_-]{1,100}\.part$/.test(entry.filename)) {
      await Promise.allSettled([sftpUnlink(session.sftp, remotePath(remoteDir, entry.filename))]);
    }
  }
  // No .deleted folder yet: nothing was deleted so far.
  const trash = (await sftpList(session.sftp, trashDir).catch(() => []))
    .map((e) => parseDeleted(e.filename))
    .filter((c): c is DeletedCopy => !!c);
  const back = newestDeleted(trash);
  const encrypted = encryptionEnabled();
  // What is to do, for the progress: the files the target lacks.
  const todo = mine.filter((name) => !theirs.has(name));
  let fileBytesTotal: number | null = cached ? null : 0;
  if (fileBytesTotal !== null)
    for (const name of todo)
      try {
        fileBytesTotal += statSync(resolve(local, name)).size;
      } catch {}
  report({ phase: "files", filesDone: 0, filesTotal: todo.length, fileBytesDone: 0, fileBytesTotal }, true);
  let filesDone = 0,
    fileBytesDone = 0;
  let files = 0,
    removed = 0,
    purged = 0;
  const gone = new Set<string>();
  for (const name of mine) {
    if (theirs.delete(name)) continue;
    report({ filesDone: ++filesDone });
    const path = resolve(local, name);
    if (!cached && !statSync(path).isFile()) continue;
    // Deleted here before and back now (e.g. restored): moved back.
    const copy = back.get(name);
    if (copy) {
      const moved = await sftpReplace(session.sftp, remotePath(trashDir, copy.name), remotePath(remoteDir, name)).then(
        () => true,
        () => false,
      );
      if (moved) {
        gone.add(copy.name);
        continue;
      }
    }
    const part = remotePath(remoteDir, `${name}.part`);
    const send = async (source: string) => {
      if (encrypted) await pipeline(createReadStream(source), sealStream(), session.sftp.createWriteStream(part));
      else await sftpUpload(session.sftp, source, part);
      try {
        fileBytesDone += statSync(source).size;
      } catch {}
      report({ fileBytesDone });
      return true;
    };
    if (!(cached ? await withUploadFile(name, send) : await send(path))) continue;
    await sftpReplace(session.sftp, part, remotePath(remoteDir, name));
    files++;
  }
  for (const name of theirs) if (listed.has(name)) theirs.delete(name);
  report({ phase: "cleanup" }, true);
  if (theirs.size) await sftpMkdirs(session.sftp, trashDir);
  for (const name of theirs) {
    await sftpReplace(session.sftp, remotePath(remoteDir, name), remotePath(trashDir, deletedName(name, now)));
    removed++;
  }
  // Deleted copies no kept backup needs, and those of files that are back.
  const here = new Set(mine);
  for (const copy of trash) {
    if (gone.has(copy.name) || !(here.has(copy.file) || (purgeable(copy, oldest) && !listed.has(copy.file)))) continue;
    await sftpUnlink(session.sftp, remotePath(trashDir, copy.name));
    purged++;
  }
  return { files, removed, purged, error: null };
}

// The space on the target (statvfs where the server offers it) and what
// Flowplan's backups take in the folder; kept for the page, never throws.
async function measure(session: SftpSession, folder: string): Promise<SftpSpace> {
  let result: SftpSpace;
  try {
    const fs = await sftpSpace(session.sftp, folder);
    const size = async (dir: string, only?: RegExp) =>
      (await sftpList(session.sftp, dir).catch(() => []))
        .filter((e) => e.attrs.isFile() && (!only || only.test(e.filename)))
        .reduce((sum, e) => sum + (Number(e.attrs.size) || 0), 0);
    const own = (await size(folder, BACKUP_FILE)) + (await size(remotePath(folder, "uploads"))) + (await size(remotePath(folder, DELETED_UPLOADS)));
    result = { at: Date.now(), total: fs?.total ?? null, free: fs?.free ?? null, used: fs?.used ?? null, folder: own, error: null };
  } catch (error) {
    const before = await readJson<SftpSpace>("instance_state", SPACE);
    result = { ...(before ?? { total: null, free: null, used: null, folder: 0 }), at: Date.now(), error: failureText(error) };
  }
  await Promise.allSettled([writeJson("instance_state", SPACE, result)]);
  return result;
}
// "Refresh" next to the space: signs in with the confirmed key only.
export async function refreshSftpSpace() {
  const s = await stored();
  if (!s?.host) throw new HttpError(400, "Zuerst das SFTP-Ziel speichern.");
  if (!s.hostKey) throw new HttpError(409, "Der Hostschlüssel des SFTP-Servers ist noch nicht bestätigt.");
  const session = await connectSftp(login(s), s.hostKey);
  try {
    return await measure(session, s.directory);
  } finally {
    session.end();
  }
}

// A session on the configured target with its folder, for the list of
// kept backups and a restore from it (modules/admin/backup-catalog.ts, #1390): signs
// in with the confirmed host key only. The caller ends the session.
export async function openSftpTarget(): Promise<{ session: SftpSession; directory: string; host: string }> {
  const s = await stored();
  if (!s?.enabled || !s.host) throw new HttpError(400, "Zuerst das SFTP-Ziel speichern.");
  if (!s.hostKey) throw new HttpError(409, "Der Hostschlüssel des SFTP-Servers ist noch nicht bestätigt.");
  const session = await connectSftp(login(s), s.hostKey);
  return { session, directory: s.directory, host: s.port === 22 ? s.host : `${s.host}:${s.port}` };
}

const failureText = (cause: unknown) => (cause instanceof HttpError ? cause.message || "SFTP: Unknown error" : `SFTP: ${errorMessage(cause) || "Unknown error"}`).slice(0, 300);

// Sends a finished copy and records the outcome; never throws.
async function transfer(copy: { copy: string; name: string; bytes: number }, now: number, report: Report): Promise<SftpRun> {
  let result: SftpRun;
  let session: SftpSession | null = null;
  try {
    const s = await stored();
    if (!s?.host) throw new HttpError(400, "Kein SFTP-Ziel eingerichtet.");
    if (!s.hostKey) throw new HttpError(409, "Der Hostschlüssel des SFTP-Servers ist noch nicht bestätigt.");
    report({ phase: "upload", name: copy.name, bytesDone: 0, bytesTotal: copy.bytes }, true);
    session = await connectSftp(login(s), s.hostKey);
    await sftpMkdirs(session.sftp, s.directory);
    const part = remotePath(s.directory, `${copy.name}.part`);
    await sftpUpload(session.sftp, copy.copy, part, (done) => report({ bytesDone: done }));
    await sftpReplace(session.sftp, part, remotePath(s.directory, copy.name));
    report({ phase: "cleanup", bytesDone: copy.bytes }, true);
    const names = (await sftpList(session.sftp, s.directory)).map((e) => e.filename).filter((n) => BACKUP_FILE.test(n));
    const old = beyondKeep(names, s.keep);
    for (const name of old) await sftpUnlink(session.sftp, remotePath(s.directory, name));
    const oldest = oldestBackup(names.filter((n) => !old.includes(n)));
    const mirrored = s.uploads ? await mirrorUploads(session, s.directory, now, oldest, report) : { files: 0, removed: 0, purged: 0, error: null };
    result = { at: now, name: copy.name, bytes: copy.bytes, ...mirrored };
    await measure(session, s.directory);
  } catch (error) {
    result = { at: now, name: copy.name, bytes: 0, files: 0, removed: 0, purged: 0, error: failureText(error) };
  } finally {
    session?.end();
  }
  await writeJson("instance_state", LAST, result);
  return result;
}

const progress = (trigger: SftpProgress["trigger"], phase: SftpPhase): SftpProgress => ({
  trigger,
  phase,
  name: "",
  bytesDone: 0,
  bytesTotal: 0,
  filesDone: 0,
  filesTotal: 0,
  fileBytesDone: 0,
  fileBytesTotal: null,
});
const reporter =
  (lock: RunHandle<SftpProgress>): Report =>
  (patch, now) =>
    lock.update(patch, now);

// The scheduled backup (modules/admin/scheduled-backup.ts makes one copy for all
// targets) sends its copy here. Skipped – null – while another SFTP run is
// going on; never throws.
export async function sendToSftp(copy: { copy: string; name: string; bytes: number }, now = Date.now()): Promise<SftpRun | null> {
  let lock: RunHandle<SftpProgress>;
  try {
    lock = await acquireRun<SftpProgress>(RUN, progress("scheduled", "upload"), BUSY);
  } catch (error) {
    if (error instanceof RunBusyError) console.warn("SFTP backup skipped: another SFTP backup is still running.");
    else console.error("SFTP backup not started", errorMessage(error) || "Unknown error");
    return null;
  }
  let result: SftpRun | null = null;
  try {
    result = await transfer(copy, now, reporter(lock));
    return result;
  } finally {
    await Promise.allSettled([lock.finish(result ? result.error : "Abgebrochen.")]);
  }
}

// "Back up now" of the SFTP target alone: takes the run (409 while one is
// going on) and returns at once with its state; `done` is the outcome,
// recorded as the last run as well – every failure ends up there, none is
// thrown at the page.
export async function startSftpBackup(now = Date.now()): Promise<{ run: SftpRunState; done: Promise<SftpRun> }> {
  if (!(await stored())?.host) throw new HttpError(400, "Zuerst das SFTP-Ziel speichern.");
  const lock = await acquireRun<SftpProgress>(RUN, progress("manual", "prepare"), BUSY);
  const work = async (): Promise<SftpRun> => {
    let path = "";
    let result: SftpRun | null = null;
    try {
      // This run holds the SFTP lock: what a killed run left goes first.
      sweepCopies("sftp");
      path = copyPath("sftp");
      let made: Awaited<ReturnType<typeof databaseCopy>>;
      try {
        made = await databaseCopy(now, path);
      } catch (error) {
        result = { at: now, name: "", bytes: 0, files: 0, removed: 0, error: (errorMessage(error) || "Unknown error").slice(0, 300) };
        await writeJson("instance_state", LAST, result);
        return result;
      }
      result = await transfer(made, now, reporter(lock));
      return result;
    } catch (error) {
      // Whatever else went wrong (disk, database): recorded all the same.
      result = { at: now, name: "", bytes: 0, files: 0, removed: 0, error: failureText(error) };
      await Promise.allSettled([writeJson("instance_state", LAST, result)]);
      return result;
    } finally {
      try {
        if (path && existsSync(path)) rmSync(path);
      } catch {}
      await Promise.allSettled([lock.finish(result ? result.error : "Abgebrochen.")]);
    }
  };
  const done = work();
  // The page may be gone by then: nothing of this may go unhandled.
  done.catch((error) => console.error("SFTP backup failed", errorMessage(error) || "Unknown error"));
  return { run: { ...lock.state }, done };
}
// The same, waiting for the end (tests, scripts).
export async function runSftpBackup(now = Date.now()) {
  return await (await startSftpBackup(now)).done;
}
