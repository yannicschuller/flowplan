// Restore from a backup while setting up a new instance (#128): on the first
// start, before any account exists, "Restore from a backup" on the setup
// screen takes
//   - an uploaded file: a scheduled backup (flowplan-….sqlite[.enc], only the
//     database; flowplan-….dump[.enc] from a PostgreSQL instance, only into
//     PostgreSQL) or a download of the whole instance (flowplan-instanz-….zip
//     [.enc], database and files), or
//   - the newest scheduled backup from an S3 bucket or SFTP server entered
//     there, with the files mirrored next to it (S3: <prefix>/uploads/, SFTP:
//     <folder>/uploads/; files deleted since then from .deleted/uploads/).
// Encrypted backups need the old instance's FLOWPLAN_ENCRYPTION_KEY (entered
// in the form, or configured here). The database is checked (integrity,
// a Flowplan database, schema not newer than this version; older ones are
// migrated when they open) and swapped in right away; with Litestream the
// container's start does it (docker/entrypoint.sh), after a restart.
//
// Guarded: only while the instance has no account, only with the setup
// token when FLOWPLAN_SETUP_TOKEN is set (and only with it when password
// sign-in is off), with the origin check and a limit per address. Once an
// account exists, every endpoint refuses.
import { errorMessage } from "@/modules/platform/error-message";
import { copyFileSync, createWriteStream, mkdirSync, openSync, readSync, closeSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import { AwsClient } from "aws4fetch";
import { z } from "zod";
import { audit, id, reopenDatabase, sql } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { firstAccount, localLoginEnabled, setupAllowed, setupToken } from "@/modules/auth/local-auth";
import { encryptionEnabled, fileIsEncrypted, fileKeyKnown, isEncrypted, parseKey, unseal, unsealFile, type Key } from "@/modules/platform/encryption";
import type { RestoreProgress, RestoreResult } from "@/modules/shared/restore-types";
import { INSTANCE_ARCHIVE_LIMIT, PGDUMP_MAGIC, cancelRestore, checkBackupDatabase, checkDumpBackup, stageInstanceRestore, type Summary } from "./instance-backup";
import { BACKUP_FILE } from "./backup-copy";
import { DELETED_UPLOADS, newestDeleted, parseDeleted, type DeletedCopy } from "@/modules/platform/deleted-uploads";
import { HostKeyError, connectSftp, remoteDirectory, remotePath, sftpDownload, sftpHost, sftpList, type SftpLogin, type SftpSession } from "./sftp";
import { storageConfig } from "@/modules/platform/storage";
import { answerPeers, askPeers, multiProcess } from "@/modules/platform/cluster/processes";

const dataDir = () => resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data");
const UPLOAD = /^[A-Za-z0-9_-]{1,100}$/;
export const SETUP_RESTORE_LIMIT = INSTANCE_ARCHIVE_LIMIT;

// RestoreResult and RestoreProgress: modules/shared/restore-types.ts, re-exported for its callers.
export type { RestoreResult, RestoreProgress };
const runtime: typeof globalThis & { flowplanSetupRestore?: RestoreProgress | null } = globalThis;
const running = () => {
  const p = runtime.flowplanSetupRestore;
  return !!p && p.phase !== "done" && p.phase !== "error";
};

// The stored contents a backup's database refers to: files (since schema 219
// under a key of their own once replaced) and their earlier versions (#1659).
function storedContents(reader: DatabaseSync): string[] {
  const keyed = reader.prepare("PRAGMA table_info(files)").all().some((c) => c.name === "content_key"); // sqlite-only
  const query = keyed ? "SELECT COALESCE(content_key,id) id FROM files UNION ALL SELECT content_key FROM file_versions" : "SELECT id FROM files";
  return reader.prepare(query).all().map((r) => String(r.id));
}

// The encrypted backup needs a key that is not here.
export class KeyRequired extends HttpError {
  needsKey = true;
  constructor(given: boolean) {
    super(
      400,
      given
        ? "Der Schlüssel passt nicht zu dieser Sicherung."
        : "Die Sicherung ist verschlüsselt. Bitte den Schlüssel der alten Instanz (FLOWPLAN_ENCRYPTION_KEY) eingeben.",
    );
  }
}

// ---- Who may ----

export async function setupRestoreOpen(token?: Parameters<typeof setupAllowed>[0]) {
  return await firstAccount() && (localLoginEnabled() || !!setupToken()) && setupAllowed(token);
}
export async function requireSetupRestore(token: Parameters<typeof setupAllowed>[0]) {
  if (!(await firstAccount())) throw new HttpError(403, "Diese Instanz ist schon eingerichtet. Wiederherstellen geht hier nur über die Administration.");
  if (!setupAllowed(token) || (!localLoginEnabled() && !setupToken()))
    throw new HttpError(403, "Diese Instanz wird mit einem Einrichtungslink eingerichtet. Frag die Person, die sie betreibt.");
}
// The swap of the file needs a restart of the container with Litestream
// (it replicates the file that is open) and with several processes
// (FLOWPLAN_PROCESSES: the others have it open).
const restartNeeded = () => process.env.FLOWPLAN_LITESTREAM_ACTIVE === "1" || multiProcess();
export function setupRestoreStatus() {
  return {
    progress: runtime.flowplanSetupRestore ?? null,
    // With Litestream the swap needs a restart of the container.
    litestream: process.env.FLOWPLAN_LITESTREAM_ACTIVE === "1",
    encryption: (() => {
      try {
        return encryptionEnabled();
      } catch {
        return false;
      }
    })(),
  };
}

// The status as the browser polls it: with several processes on the host
// (FLOWPLAN_PROCESSES) the poll may reach another process than the one
// restoring – that one's progress then.
answerPeers("setup-restore", () => runtime.flowplanSetupRestore ?? null);
export async function sharedSetupRestoreStatus() {
  const status = setupRestoreStatus();
  if (status.progress || !multiProcess()) return status;
  const [progress] = await askPeers<RestoreProgress>("setup-restore");
  return { ...status, progress: progress ?? null };
}

// ---- The file ----

const restoreText = z.string();
export function keysFrom(input: Parameters<typeof restoreText.safeParse>[0]): Key[] {
  const text = restoreText.safeParse(input).data;
  if (!text?.trim()) return [];
  try {
    return [parseKey(text, "Schlüssel")];
  } catch {
    throw new HttpError(400, "Der Schlüssel muss 32 Bytes lang sein (base64 oder 64 Hex-Zeichen).");
  }
}
export function head(path: string, length: number) {
  const buffer = Buffer.alloc(length);
  const fd = openSync(path, "r");
  try {
    return buffer.subarray(0, readSync(fd, buffer, 0, length, 0));
  } finally {
    closeSync(fd);
  }
}
const SQLITE = Buffer.from("SQLite format 3\0");
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

// flowplan-2026-11-06-03-00.sqlite → when the scheduled backup was made.
export function dateFromName(input: Parameters<typeof restoreText.safeParse>[0]) {
  const name = restoreText.safeParse(input).data;
  const m = name ? /flowplan-(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})\.(sqlite|dump)/.exec(name) : null;
  return m ? `${m[1]}T${m[2]}:${m[3]}:00.000Z` : "";
}

type Fetcher = (ids: string[], folder: string, progress: RestoreProgress) => Promise<number>;

// Checks, stages and applies a backup file. `fetchFiles` brings the uploads
// a database-only backup refers to (from the bucket or SFTP server).
export async function restoreBackupFile(path: string, keys: Key[], progress: RestoreProgress, fetchFiles?: Fetcher, createdAt = ""): Promise<RestoreResult> {
  const tmp = resolve(dataDir(), "tmp");
  mkdirSync(tmp, { recursive: true });
  const plain = resolve(tmp, `setup-restore-${id()}.plain`);
  const staging = resolve(dataDir(), `restore-staging-${id()}`);
  try {
    progress.phase = "check";
    let file = path;
    if (fileIsEncrypted(path)) {
      if (!fileKeyKnown(path, keys)) throw new KeyRequired(keys.length > 0);
      try {
        await unsealFile(path, plain, keys);
      } catch {
        throw new HttpError(400, "Entschlüsseln fehlgeschlagen: falscher Schlüssel oder beschädigte Datei.");
      }
      file = plain;
    }
    const start = head(file, 16);
    let summary: Summary;
    let missingFiles = 0;
    if (start.subarray(0, 4).equals(ZIP)) {
      // The whole instance: database and files (modules/admin/instance-backup.ts).
      summary = await stageInstanceRestore(file);
    } else if (start.equals(SQLITE) || start.subarray(0, 5).equals(PGDUMP_MAGIC)) {
      mkdirSync(resolve(staging, "uploads"), { recursive: true });
      let checked: Omit<Summary, "createdAt" | "files">;
      let ids: string[];
      if (start.equals(SQLITE)) {
        const database = resolve(staging, "flowplan.sqlite");
        if (file === plain) renameSync(plain, database);
        else copyFileSync(file, database);
        checked = checkBackupDatabase(database);
        const reader = new DatabaseSync(database, { readOnly: true });
        try {
          ids = storedContents(reader).filter((n) => UPLOAD.test(n));
        } finally {
          reader.close();
        }
      } else {
        // A scheduled backup of a PostgreSQL instance (pg_dump,
        // modules/platform/pg-backup.ts): restored with pg_restore, so only into
        // PostgreSQL. modules/platform/db-restore.ts loads it when the database opens.
        if (sql.name !== "postgres") await checkDumpBackup(file);
        const dump = resolve(staging, "flowplan.dump");
        if (file === plain) renameSync(plain, dump);
        else copyFileSync(file, dump);
        const found = await checkDumpBackup(dump);
        checked = found.checked;
        ids = found.fileIds.filter((n) => UPLOAD.test(n));
      }
      if (fetchFiles) {
        progress.phase = "files";
        progress.filesTotal = ids.length;
        progress.filesDone = 0;
        missingFiles = await fetchFiles(ids, resolve(staging, "uploads"), progress);
      } else if (ids.length) {
        // An uploaded database-only backup brings no files: what this
        // instance's own bucket (S3_*) does not have is missing.
        const there = await bucketUploads().catch((error) => {
          console.error("Wiederherstellung beim Einrichten: Bucket nicht lesbar", errorMessage(error) || "Unknown error");
          return new Set<string>();
        });
        missingFiles = ids.filter((name) => !there.has(name)).length;
      }
      summary = { createdAt, ...checked, files: progress.filesDone };
      writeFileSync(resolve(staging, "READY"), JSON.stringify(summary));
      cancelRestore();
      renameSync(staging, resolve(dataDir(), "restore-pending"));
    } else throw new HttpError(400, "Das ist keine K-Note-Sicherung (weder Datenbank noch Instanzsicherung).");
    // Someone set the instance up in the meantime: nothing is replaced.
    if (!(await firstAccount())) {
      cancelRestore();
      throw new HttpError(403, "Diese Instanz ist schon eingerichtet. Wiederherstellen geht hier nur über die Administration.");
    }
    progress.phase = "apply";
    const restart = restartNeeded();
    if (!restart) await reopenDatabase();
    const keyHint = keys.length > 0 && !setupRestoreStatus().encryption;
    await audit("", "instance.restore.setup", "", JSON.stringify({ ...summary, missingFiles, source: progress.source, restart }));
    const restartFor = !restart ? undefined : process.env.FLOWPLAN_LITESTREAM_ACTIVE === "1" ? ("litestream" as const) : ("processes" as const);
    return { ...summary, missingFiles, restart, restartFor, keyHint };
  } finally {
    rmSync(plain, { force: true });
    rmSync(staging, { recursive: true, force: true });
  }
}

// The uploads in the bucket this instance is configured with (S3_*): they
// are fetched from there when needed (modules/platform/storage.ts, ensureLocal).
async function bucketUploads() {
  const config = storageConfig();
  if (!config) return new Set<string>();
  const { accessKeyId, secretAccessKey, region } = config;
  const aws = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region, retries: 1 });
  const folder = [config.prefix, "uploads/"].filter(Boolean).join("/");
  return new Set((await listS3(aws, `${config.endpoint}/${encodeURIComponent(config.bucket)}`, folder)).map((k) => k.slice(folder.length)));
}

// An uploaded file (the request streams it to disk first).
export async function restoreUpload(path: string, keyText: Parameters<typeof keysFrom>[0], fileName?: Parameters<typeof dateFromName>[0]) {
  if (running()) throw new HttpError(409, "Es läuft schon eine Wiederherstellung.");
  const keys = keysFrom(keyText);
  const size = statSync(path).size;
  const progress: RestoreProgress = {
    source: "upload",
    phase: "check",
    bytesDone: size,
    bytesTotal: size,
    filesDone: 0,
    filesTotal: 0,
    startedAt: Date.now(),
    error: null,
    needsKey: false,
    result: null,
  };
  runtime.flowplanSetupRestore = progress;
  try {
    progress.result = await restoreBackupFile(path, keys, progress, undefined, dateFromName(fileName));
    progress.phase = "done";
    return progress.result;
  } catch (error) {
    progress.phase = "error";
    progress.error = error instanceof HttpError ? error.message : "Wiederherstellung fehlgeschlagen.";
    progress.needsKey = error instanceof KeyRequired;
    throw error;
  }
}

// ---- From a bucket or SFTP server ----

const s3Schema = z.object({
  endpoint: z.string().trim().url().max(500),
  bucket: z.string().trim().min(1).max(200),
  region: z.string().trim().max(100).optional(),
  prefix: z.string().trim().max(300).optional(),
  accessKeyId: z.string().trim().min(1).max(500),
  secretAccessKey: z.string().min(1).max(500),
});
const sftpSchema = z.object({
  host: z.string().max(260),
  port: z.number().int().min(1).max(65535).default(22),
  username: z.string().trim().min(1).max(200),
  password: z.string().max(1000).optional(),
  privateKey: z.string().max(20_000).optional(),
  passphrase: z.string().max(1000).optional(),
  directory: z.string().max(500).default("flowplan-backups"),
  fingerprint: z.string().max(200).optional(),
});

function s3Target(input: Parameters<typeof s3Schema.safeParse>[0]) {
  const parsed = s3Schema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "Bitte Adresse, Bucket und Zugangsschlüssel des S3-Speichers angeben.");
  const b = parsed.data;
  if (!/^https?:\/\//.test(b.endpoint)) throw new HttpError(400, "Die Adresse des S3-Speichers muss mit https:// oder http:// beginnen.");
  const prefix = (b.prefix ?? "flowplan").replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9._\-/]*$/.test(prefix) || prefix.split("/").includes("..")) throw new HttpError(400, "Ungültiger Ordner im Bucket.");
  const region = b.region || "us-east-1";
  const aws = new AwsClient({ accessKeyId: b.accessKeyId, secretAccessKey: b.secretAccessKey, service: "s3", region, retries: 1 });
  const base = `${b.endpoint.replace(/\/+$/, "")}/${encodeURIComponent(b.bucket)}`;
  const key = (path: string) => [prefix, path].filter(Boolean).join("/");
  return { aws, base, key, prefix };
}
function sftpTarget(input: Parameters<typeof sftpSchema.safeParse>[0]) {
  const parsed = sftpSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "Bitte Server, Benutzer und Anmeldung des SFTP-Ziels angeben.");
  const b = parsed.data;
  const login: SftpLogin = {
    host: sftpHost(b.host),
    port: b.port,
    username: b.username,
    ...(b.privateKey?.trim() ? { privateKey: b.privateKey, passphrase: b.passphrase || undefined } : { password: b.password || "" }),
  };
  return { login, directory: remoteDirectory(b.directory), fingerprint: b.fingerprint?.trim() || null };
}

// The SFTP server's host key, without signing in: shown in the form to be
// compared and confirmed before credentials are sent.
export async function probeSftp(input: Parameters<typeof sftpTarget>[0]) {
  const { login } = sftpTarget(input);
  try {
    const session = await connectSftp({ ...login, password: undefined, privateKey: undefined }, null, 15_000);
    session.end();
  } catch (error) {
    if (error instanceof HostKeyError) return { fingerprint: error.fingerprint };
    throw error;
  }
  throw new HttpError(502, "Verbindung zum SFTP-Server fehlgeschlagen.", { service: "sftp" });
}

// Writes a response body to a file, counting bytes.
async function saveBody(response: Response, target: string, progress: RestoreProgress, limit = SETUP_RESTORE_LIMIT) {
  if (!response.body) throw new HttpError(502, "Leere Antwort des Speichers.", { service: "s3", host: response.url });
  let size = 0;
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      progress.bytesDone += chunk.length;
      if (size > limit) return done(new HttpError(413, "Sicherung ist zu groß."));
      done(null, chunk);
    },
  });
  const body = response.body;
  if (!(body instanceof NodeReadableStream)) throw new TypeError("Expected a web stream");
  await pipeline(Readable.fromWeb(body), count, createWriteStream(target, { flags: "wx" }));
}

// All keys under a prefix, page by page.
async function listS3(aws: AwsClient, base: string, prefix: string) {
  const keys: string[] = [];
  let token = "";
  for (let page = 0; page < 1000; page++) {
    const response = await aws.fetch(`${base}?list-type=2&prefix=${encodeURIComponent(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`);
    if (!response.ok) throw new HttpError(502, `Liste: HTTP ${response.status}`, { service: "s3", host: base });
    const xml = await response.text();
    keys.push(...[...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? "") : "";
    if (!token) break;
  }
  return keys;
}

async function fromS3(input: Parameters<typeof s3Target>[0], keys: Key[], progress: RestoreProgress) {
  const { aws, base, key } = s3Target(input);
  progress.phase = "connect";
  const list = await aws.fetch(`${base}?list-type=2&prefix=${encodeURIComponent(key("backups/"))}`).catch(() => {
    throw new HttpError(502, "Der S3-Speicher ist nicht erreichbar.", { service: "s3", host: base });
  });
  if (list.status === 403 || list.status === 401) throw new HttpError(400, "Der S3-Speicher lehnt die Zugangsschlüssel ab.");
  if (!list.ok) throw new HttpError(502, `Liste der Sicherungen: HTTP ${list.status}`, { service: "s3", host: base });
  const names = [...(await list.text()).matchAll(/<Key>([^<]+)<\/Key>/g)]
    .map((m) => m[1])
    .filter((k) => k.startsWith(key("backups/")) && BACKUP_FILE.test(k.slice(key("backups/").length)));
  const newest = names.sort().pop();
  if (!newest) throw new HttpError(404, "Im Bucket liegt keine geplante Sicherung (Ordner backups/).");
  const tmp = resolve(dataDir(), "tmp");
  mkdirSync(tmp, { recursive: true });
  const file = resolve(tmp, `setup-download-${id()}`);
  try {
    progress.phase = "download";
    const response = await aws.fetch(`${base}/${newest.split("/").map(encodeURIComponent).join("/")}`);
    if (!response.ok) throw new HttpError(502, `Herunterladen: HTTP ${response.status}`, { service: "s3", host: base });
    progress.bytesTotal = Number(response.headers.get("content-length")) || 0;
    await saveBody(response, file, progress);
    const fetchFiles: Fetcher = async (ids, folder) => {
      // Files deleted after the backup was made wait in .deleted/uploads/
      // (modules/platform/deleted-uploads.ts).
      let deleted: Map<string, DeletedCopy> | null = null;
      const deletedCopy = async (name: string) => {
        deleted ??= newestDeleted(
          (await listS3(aws, base, key(`${DELETED_UPLOADS}/`)).catch(() => []))
            .map((k) => parseDeleted(k.slice(key(`${DELETED_UPLOADS}/`).length)))
            .filter((c): c is DeletedCopy => !!c),
        );
        return deleted.get(name);
      };
      const get = async (path: string) => {
        const request = aws.fetch(`${base}/${key(path).split("/").map(encodeURIComponent).join("/")}`);
        try {
          return await request;
        } catch {
          return null;
        }
      };
      let missing = 0;
      for (const name of ids) {
        let object = await get(`uploads/${name}`);
        if (!object?.ok) {
          const copy = await deletedCopy(name);
          if (copy) object = await get(`${DELETED_UPLOADS}/${copy.name}`);
        }
        if (!object?.ok) {
          missing++;
          continue;
        }
        const raw = Buffer.from(await object.arrayBuffer());
        let data: Buffer;
        try {
          data = unseal(raw, keys);
        } catch {
          throw isEncrypted(raw) ? new KeyRequired(keys.length > 0) : new HttpError(400, "Eine Datei im Bucket ist beschädigt.");
        }
        writeFileSync(resolve(folder, name), data, { flag: "wx" });
        progress.filesDone++;
      }
      return missing;
    };
    return await restoreBackupFile(file, keys, progress, fetchFiles, dateFromName(newest));
  } finally {
    rmSync(file, { force: true });
  }
}

async function fromSftp(input: Parameters<typeof sftpTarget>[0], keys: Key[], progress: RestoreProgress) {
  const { login, directory, fingerprint } = sftpTarget(input);
  if (!fingerprint) throw new HttpError(400, "Bitte zuerst den Hostschlüssel des SFTP-Servers prüfen und bestätigen.");
  progress.phase = "connect";
  const session: SftpSession = await connectSftp(login, fingerprint).catch((error) => {
    throw error instanceof HostKeyError ? new HttpError(409, "Der Hostschlüssel des SFTP-Servers stimmt nicht mit dem bestätigten überein.") : error;
  });
  const tmp = resolve(dataDir(), "tmp");
  mkdirSync(tmp, { recursive: true });
  const file = resolve(tmp, `setup-download-${id()}`);
  try {
    const entries = await sftpList(session.sftp, directory).catch(() => {
      throw new HttpError(404, "Den Ordner gibt es auf dem SFTP-Server nicht.");
    });
    const newest = entries
      .filter((e) => BACKUP_FILE.test(e.filename))
      .sort((a, b) => (a.filename < b.filename ? -1 : 1))
      .pop();
    if (!newest) throw new HttpError(404, "Im Ordner auf dem SFTP-Server liegt keine Sicherung.");
    if (newest.attrs.size > SETUP_RESTORE_LIMIT) throw new HttpError(413, "Sicherung ist zu groß.");
    progress.phase = "download";
    progress.bytesTotal = newest.attrs.size;
    await sftpDownload(session.sftp, remotePath(directory, newest.filename), file, (done) => {
      progress.bytesDone = done;
    });
    const fetchFiles: Fetcher = async (ids, folder) => {
      const there = new Set(
        (await sftpList(session.sftp, remotePath(directory, "uploads")).catch(() => [])).map((e) => e.filename).filter((n) => UPLOAD.test(n)),
      );
      // Files deleted after the backup was made wait in .deleted/uploads/
      // (modules/platform/deleted-uploads.ts).
      const deleted = newestDeleted(
        (await sftpList(session.sftp, remotePath(directory, DELETED_UPLOADS)).catch(() => []))
          .map((e) => parseDeleted(e.filename))
          .filter((c): c is DeletedCopy => !!c),
      );
      let missing = 0;
      for (const name of ids) {
        const copy = there.has(name) ? null : deleted.get(name);
        if (!there.has(name) && !copy) {
          missing++;
          continue;
        }
        const target = resolve(folder, name);
        const download = `${target}.download`;
        await sftpDownload(session.sftp, remotePath(directory, copy ? `${DELETED_UPLOADS}/${copy.name}` : `uploads/${name}`), download);
        if (fileIsEncrypted(download)) {
          if (!fileKeyKnown(download, keys)) throw new KeyRequired(keys.length > 0);
          await unsealFile(download, target, keys);
          rmSync(download, { force: true });
        } else renameSync(download, target);
        progress.filesDone++;
      }
      return missing;
    };
    return await restoreBackupFile(file, keys, progress, fetchFiles, dateFromName(newest.filename));
  } finally {
    session.end();
    rmSync(file, { force: true });
  }
}

// Starts fetching and restoring in the background; the setup screen asks
// for the progress (setupRestoreStatus).
export function startRemoteRestore(source: "s3" | "sftp", input: Parameters<typeof s3Target | typeof sftpTarget>[0], keyText: Parameters<typeof keysFrom>[0]) {
  if (running()) throw new HttpError(409, "Es läuft schon eine Wiederherstellung.");
  const keys = keysFrom(keyText);
  // Checked now, so the form shows mistakes right away.
  if (source === "s3") s3Target(input);
  else if (!sftpTarget(input).fingerprint) throw new HttpError(400, "Bitte zuerst den Hostschlüssel des SFTP-Servers prüfen und bestätigen.");
  const progress: RestoreProgress = {
    source,
    phase: "connect",
    bytesDone: 0,
    bytesTotal: 0,
    filesDone: 0,
    filesTotal: 0,
    startedAt: Date.now(),
    error: null,
    needsKey: false,
    result: null,
  };
  runtime.flowplanSetupRestore = progress;
  (source === "s3" ? fromS3(input, keys, progress) : fromSftp(input, keys, progress))
    .then((result) => {
      progress.result = result;
      progress.phase = "done";
    })
    .catch((error) => {
      progress.phase = "error";
      progress.needsKey = error instanceof KeyRequired;
      progress.error = error instanceof HttpError ? error.message : "Wiederherstellung fehlgeschlagen.";
      // Never the error object: it could carry what was entered.
      if (!(error instanceof HttpError)) console.error("Wiederherstellung beim Einrichten fehlgeschlagen:", errorMessage(error) || "Unknown error");
    });
  return progress;
}
// Waits for a running restore (tests).
export async function setupRestoreSettled() {
  while (running()) await new Promise((done) => setTimeout(done, 20));
  return runtime.flowplanSetupRestore ?? null;
}
// Where an upload is streamed to (the data folder's tmp).
export function uploadTarget() {
  const tmp = resolve(dataDir(), "tmp");
  mkdirSync(tmp, { recursive: true });
  return resolve(tmp, `setup-upload-${id()}`);
}
