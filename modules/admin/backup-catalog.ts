// The kept scheduled backups and a restore from them (#1390), for
// Administration → Speicher & Sicherung. Lists the copies on each target
// the scheduled backup writes to – the data folder (backups/, also when that
// is a mounted SMB or NFS share), the S3 bucket (<prefix>/backups/) and the
// SFTP server (its folder) – SQLite copies and pg_dump archives, plain or
// encrypted (flowplan-….sqlite[.enc], flowplan-….dump[.enc]).
//
// "Prüfen" fetches one copy (from the bucket or SFTP server into the data
// folder's tmp, a copy in the data folder is read where it is), decrypts it
// with the configured keys and runs the checks of a restore – SQLite:
// integrity_check, a Flowplan database, not from a newer version, in a
// worker thread (modules/platform/worker-pool.ts, "backup.check"); pg_dump: the archive
// check of modules/platform/pg-backup.ts – without changing anything. "Wiederherstellen"
// does the same and stages it like "Aus Sicherung wiederherstellen" with an
// upload (modules/admin/instance-backup.ts): applied at the next start, the state
// before kept as pre-restore-…; only the database, the files stay.
//
// One job at a time per process, in the background; the page polls its
// progress (backupJobStatus). Only names from the listing of that target
// are taken (no paths), every temporary file goes when the job ends.
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, statfsSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ReadableStream as NodeReadableStream } from "node:stream/web";
import { audit, id } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { errorMessage } from "@/modules/platform/error-message";
import { BACKUP_FILE, roomForCopy } from "./backup-copy";
import { fileIsEncrypted, fileKeyKnown, unsealFile } from "@/modules/platform/encryption";
import { INSTANCE_ARCHIVE_LIMIT, PGDUMP_MAGIC, checkBackupDatabase, checkDumpBackup, pendingRestore, stageDatabaseRestore, stageDumpRestore } from "./instance-backup";
import { dateFromName, head } from "./setup-restore";
import { bucketFetch, storageConfig } from "@/modules/platform/storage";
import { openSftpTarget, sftpBackupActive } from "./sftp-backup";
import { remotePath, sftpDownload, sftpList } from "./sftp";
import { offThread } from "@/modules/platform/worker-pool";
import { answerPeers, askPeers, multiProcess } from "@/modules/platform/cluster/processes";
import { clusterMode } from "@/modules/platform/cluster/config";
import { installMethod } from "./diagnostics";

const dataDir = () => resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data");
const localFolder = () => resolve(dataDir(), "backups");
// The newest this many per target are shown (and can be picked).
export const LIST_LIMIT = 30;
const SQLITE = Buffer.from("SQLite format 3\0");

export type BackupTarget = "local" | "s3" | "sftp";
export type BackupEntry = { name: string; bytes: number; at: number; encrypted: boolean; format: "sqlite" | "pg_dump" };
export type TargetWhere =
  | { kind: "local"; path: string; share: string | null }
  | { kind: "s3"; endpoint: string; bucket: string; folder: string }
  | { kind: "sftp"; host: string; folder: string; keep: number; files: boolean };
export type TargetListing = { target: BackupTarget; where: TargetWhere; entries: BackupEntry[]; total: number; error: string | null };

const entryOf = (name: string, bytes: number, fallbackAt: number): BackupEntry => {
  const fromName = Date.parse(dateFromName(name));
  return {
    name,
    bytes,
    at: Number.isFinite(fromName) ? fromName : fallbackAt,
    encrypted: name.endsWith(".enc"),
    format: /\.dump(\.enc)?$/.test(name) ? "pg_dump" : "sqlite",
  };
};
// Newest first (the names sort by time).
const newestFirst = (entries: BackupEntry[]) => [...entries].sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));

// The file system the folder is on, when it is a network share (SMB or NFS
// mounted into the container): named in the overview.
export function shareOf(path: string, mounts = readMounts()): string | null {
  let best: { point: string; type: string } | null = null;
  for (const line of mounts.split("\n")) {
    const [, point, type] = line.split(" ");
    if (!point || !type) continue;
    const mount = point.replace(/\\040/g, " ");
    if ((path === mount || path.startsWith(mount.endsWith(sep) ? mount : mount + sep)) && (!best || mount.length > best.point.length)) best = { point: mount, type };
  }
  if (!best) return null;
  if (/^(cifs|smb3?|smbfs)$/.test(best.type)) return "SMB";
  if (/^nfs4?$/.test(best.type)) return "NFS";
  return null;
}
function readMounts() {
  try {
    return readFileSync("/proc/self/mounts", "utf8");
  } catch {
    return "";
  }
}

export function listLocal(): BackupEntry[] {
  const folder = localFolder();
  if (!existsSync(folder)) return [];
  const entries: BackupEntry[] = [];
  for (const name of readdirSync(folder)) {
    if (!BACKUP_FILE.test(name)) continue;
    try {
      const s = statSync(resolve(folder, name));
      if (s.isFile()) entries.push(entryOf(name, s.size, s.mtimeMs));
    } catch {}
  }
  return newestFirst(entries);
}

const xmlText = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
export async function listS3(): Promise<BackupEntry[]> {
  const config = storageConfig();
  if (!config) return [];
  const folder = `${config.prefix ? `${config.prefix}/` : ""}backups/`;
  const entries: BackupEntry[] = [];
  let token = "";
  for (let page = 0; page < 100; page++) {
    const response = await bucketFetch(`?list-type=2&prefix=${encodeURIComponent(folder)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`, { method: "GET" });
    if (!response.ok) throw new HttpError(502, `Liste der Sicherungen im Bucket: HTTP ${response.status}`, { service: "s3" });
    const xml = await response.text();
    for (const [, block] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = xmlText(/<Key>([^<]*)<\/Key>/.exec(block)?.[1] ?? "");
      const name = key.slice(folder.length);
      if (!key.startsWith(folder) || !BACKUP_FILE.test(name)) continue;
      const size = Number(/<Size>(\d+)<\/Size>/.exec(block)?.[1] ?? 0);
      const modified = Date.parse(/<LastModified>([^<]*)<\/LastModified>/.exec(block)?.[1] ?? "");
      entries.push(entryOf(name, size, Number.isFinite(modified) ? modified : 0));
    }
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? xmlText(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? "") : "";
    if (!token) break;
  }
  return newestFirst(entries);
}

export async function listSftp(): Promise<BackupEntry[]> {
  const { session, directory } = await openSftpTarget();
  try {
    const files = await sftpList(session.sftp, directory).catch(() => {
      throw new HttpError(404, "Den Ordner gibt es auf dem SFTP-Server nicht.");
    });
    return newestFirst(
      files.filter((e) => BACKUP_FILE.test(e.filename) && e.attrs.isFile()).map((e) => entryOf(e.filename, Number(e.attrs.size) || 0, (Number(e.attrs.mtime) || 0) * 1000)),
    );
  } finally {
    session.end();
  }
}

const message = (cause: unknown) => (cause instanceof HttpError ? cause.message : String(errorMessage(cause) || cause)).slice(0, 300);

// Every target with its newest LIST_LIMIT copies; a target that cannot be
// read says why instead.
export async function listBackups(): Promise<TargetListing[]> {
  const out: TargetListing[] = [];
  const local = localFolder();
  const config = storageConfig();
  const listing = async (target: BackupTarget, where: TargetWhere, read: () => BackupEntry[] | Promise<BackupEntry[]>): Promise<TargetListing> => {
    try {
      const all = await read();
      return { target, where, entries: all.slice(0, LIST_LIMIT), total: all.length, error: null };
    } catch (error) {
      return { target, where, entries: [], total: 0, error: message(error) };
    }
  };
  // The data folder: the scheduled backup's target without S3, and the
  // copies left there from before S3 was set up.
  if (!config || listLocal().length) out.push(await listing("local", { kind: "local", path: local, share: shareOf(local) }, listLocal));
  if (config)
    out.push(
      await listing("s3", { kind: "s3", endpoint: config.endpoint.replace(/^https?:\/\//, ""), bucket: config.bucket, folder: `${config.prefix ? `${config.prefix}/` : ""}backups/` }, listS3),
    );
  if (await sftpBackupActive()) {
    const { sftpBackupSettings } = await import("./sftp-backup");
    const s = await sftpBackupSettings();
    out.push(await listing("sftp", { kind: "sftp", host: s.port === 22 ? s.host : `${s.host}:${s.port}`, folder: s.directory, keep: s.keep, files: s.uploads }, listSftp));
  }
  return out;
}

// ---- Verify and restore ----

export type JobPhase = "download" | "decrypt" | "check" | "stage" | "done" | "error";
export type JobResult = {
  format: "sqlite" | "pg_dump";
  encrypted: boolean;
  createdAt: string;
  users: number;
  workspaces: number;
  pages: number;
  schema?: number;
};
export type BackupJob = {
  id: string;
  kind: "verify" | "restore";
  target: BackupTarget;
  name: string;
  phase: JobPhase;
  bytesDone: number;
  bytesTotal: number;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
  result: JobResult | null;
};
declare global {
  var flowplanBackupJob: BackupJob | null | undefined;
}
const running = (job: BackupJob | null | undefined) => !!job && job.phase !== "done" && job.phase !== "error";

// With several processes on the host the poll may reach another process
// than the one working: its job then.
answerPeers("backup-job", () => globalThis.flowplanBackupJob ?? null);
export async function backupJobStatus(): Promise<BackupJob | null> {
  const own = globalThis.flowplanBackupJob ?? null;
  if (running(own) || !multiProcess()) return own;
  const peers = (await askPeers<BackupJob | null>("backup-job")).filter((job): job is BackupJob => !!job);
  return peers.find(running) ?? own ?? peers.sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
}

// The word typed into the confirmation: the instance's name when it has
// one, or WIEDERHERSTELLEN / RESTORE.
export function confirmationMatches(typed: string | undefined, instanceName: string) {
  if (typed === undefined) return false;
  const text = typed.trim();
  if (!text) return false;
  return text === "WIEDERHERSTELLEN" || text === "RESTORE" || (!!instanceName.trim() && text === instanceName.trim());
}

// The entry of that name on that target – only names from its listing.
async function pick(target: BackupTarget, name: string): Promise<BackupEntry> {
  if (!BACKUP_FILE.test(name) || name.includes("/") || name.includes("\\") || name.includes(".."))
    throw new HttpError(400, "Ungültiger Name einer Sicherung.");
  const all = target === "local" ? listLocal() : target === "s3" ? (storageConfig() ? await listS3() : []) : (await sftpBackupActive()) ? await listSftp() : [];
  const entry = all.find((e) => e.name === name);
  if (!entry) throw new HttpError(404, "Diese Sicherung gibt es am Ziel nicht (mehr).");
  return entry;
}

function freeBytes(dir: string): number | null {
  try {
    const s = statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

// Brings the copy into the data folder's tmp (a local one is read where it
// is, and copied only for a restore, which moves the file it stages).
async function fetchCopy(job: BackupJob, entry: BackupEntry, tmp: string, needOwnFile: boolean): Promise<{ path: string; own: boolean }> {
  job.phase = "download";
  job.bytesTotal = entry.bytes;
  if (entry.bytes > INSTANCE_ARCHIVE_LIMIT) throw new HttpError(413, "Sicherung ist zu groß.");
  if (!roomForCopy(entry.bytes, entry.encrypted || needOwnFile, freeBytes(tmp)))
    throw new HttpError(507, "Zu wenig Speicherplatz im Datenordner für die Kopie der Sicherung.");
  const file = resolve(tmp, `backup-job-${id()}`);
  if (job.target === "local") {
    const source = resolve(localFolder(), entry.name);
    // Never outside the folder (the name is checked; this is the guard).
    if (!source.startsWith(localFolder() + sep)) throw new HttpError(400, "Ungültiger Name einer Sicherung.");
    if (!needOwnFile) {
      job.bytesDone = entry.bytes;
      return { path: source, own: false };
    }
    await copyFile(source, file);
    job.bytesDone = entry.bytes;
    return { path: file, own: true };
  }
  if (job.target === "s3") {
    const response = await bucketFetch(`backups/${encodeURIComponent(entry.name)}`, { method: "GET" }).catch((error) => {
      throw new HttpError(502, `Der S3-Speicher ist nicht erreichbar: ${message(error)}`, { service: "s3" });
    });
    if (!response.ok || !response.body) throw new HttpError(502, `Herunterladen aus dem Bucket: HTTP ${response.status}`, { service: "s3" });
    job.bytesTotal = Number(response.headers.get("content-length")) || entry.bytes;
    const count = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        job.bytesDone += chunk.length;
        if (job.bytesDone > INSTANCE_ARCHIVE_LIMIT) return done(new HttpError(413, "Sicherung ist zu groß."));
        done(null, chunk);
      },
    });
    try {
      const body = response.body;
      if (!(body instanceof NodeReadableStream)) throw new TypeError("Expected a web stream");
      await pipeline(Readable.fromWeb(body), count, createWriteStream(file, { flags: "wx", mode: 0o600 }));
    } catch (error) {
      rmSync(file, { force: true });
      throw error instanceof HttpError ? error : new HttpError(502, `Herunterladen aus dem Bucket abgebrochen: ${message(error)}`, { service: "s3" });
    }
    return { path: file, own: true };
  }
  const { session, directory } = await openSftpTarget();
  try {
    await sftpDownload(session.sftp, remotePath(directory, entry.name), file, (done, total) => {
      job.bytesDone = done;
      if (total) job.bytesTotal = total;
    });
  } catch (error) {
    rmSync(file, { force: true });
    throw error instanceof HttpError ? error : new HttpError(502, `Herunterladen vom SFTP-Server abgebrochen: ${message(error)}`, { service: "sftp" });
  } finally {
    session.end();
  }
  return { path: file, own: true };
}

// The check of a database file, off the request thread.
const checkDatabase = (path: string) => offThread("backup.check", [path], async () => checkBackupDatabase(path), { timeoutMs: 60 * 60_000 });

async function work(job: BackupJob, entry: BackupEntry, actorId: string) {
  const tmp = resolve(dataDir(), "tmp");
  mkdirSync(tmp, { recursive: true });
  const temporary: string[] = [];
  try {
    const copy = await fetchCopy(job, entry, tmp, job.kind === "restore");
    if (copy.own) temporary.push(copy.path);
    let file = copy.path;
    const encrypted = fileIsEncrypted(file);
    if (encrypted) {
      job.phase = "decrypt";
      if (!fileKeyKnown(file))
        throw new HttpError(
          400,
          "Die Sicherung ist verschlüsselt, aber ihr Schlüssel ist hier nicht eingerichtet. Den Schlüssel, mit dem sie erstellt wurde, als FLOWPLAN_ENCRYPTION_KEY (oder FLOWPLAN_ENCRYPTION_KEY_PREVIOUS) setzen.",
        );
      const plain = resolve(tmp, `backup-job-${id()}.plain`);
      temporary.push(plain);
      try {
        await unsealFile(file, plain);
      } catch {
        throw new HttpError(400, "Entschlüsseln fehlgeschlagen: falscher Schlüssel oder beschädigte Datei.");
      }
      if (copy.own) rmSync(copy.path, { force: true });
      file = plain;
    }
    job.phase = "check";
    const start = head(file, 16);
    const createdAt = dateFromName(entry.name);
    let checked: Omit<JobResult, "format" | "encrypted" | "createdAt">;
    let format: JobResult["format"];
    if (start.equals(SQLITE)) {
      format = "sqlite";
      if (job.kind === "restore") {
        job.phase = "stage";
        checked = await stageDatabaseRestore(file, createdAt, checkDatabase);
      } else checked = await checkDatabase(file);
    } else if (start.subarray(0, 5).equals(PGDUMP_MAGIC)) {
      format = "pg_dump";
      if (job.kind === "restore") {
        job.phase = "stage";
        checked = await stageDumpRestore(file, createdAt);
      } else checked = (await checkDumpBackup(file)).checked;
    } else throw new HttpError(400, "Das ist keine Flowplan-Sicherung (weder SQLite-Datenbank noch PostgreSQL-Dump).");
    const { users, workspaces, pages, schema } = checked;
    job.result = { format, encrypted, createdAt, users, workspaces, pages, schema };
    job.phase = "done";
    await audit(
      actorId,
      job.kind === "restore" ? "instance.restore.staged" : "backup.verify",
      "",
      JSON.stringify({ target: job.target, name: entry.name, ok: true, ...job.result }),
    ).catch((cause) => console.error("Backup audit entry failed", errorMessage(cause)));
  } catch (error) {
    job.phase = "error";
    job.error = error instanceof HttpError ? error.message : "Die Sicherung ließ sich nicht prüfen.";
    if (!(error instanceof HttpError)) console.error(`Backup ${job.kind} failed:`, errorMessage(error));
    await audit(
      actorId,
      job.kind === "restore" ? "instance.restore.failed" : "backup.verify",
      "",
      JSON.stringify({ target: job.target, name: entry.name, ok: false, error: job.error }),
    ).catch((cause) => console.error("Backup audit entry failed", errorMessage(cause)));
  } finally {
    job.finishedAt = Date.now();
    for (const path of temporary) rmSync(path, { force: true });
  }
}

// Starts a check or a restore in the background and answers at once.
// `confirm` (restore only): what was typed into the confirmation.
export async function startBackupJob(
  actorId: string,
  input: { kind: "verify" | "restore"; target: BackupTarget; name: string; confirm?: string },
  instanceName: string,
): Promise<{ job: BackupJob; done: Promise<void> }> {
  if (running(globalThis.flowplanBackupJob) || running(await backupJobStatus())) throw new HttpError(409, "Es wird schon eine Sicherung geprüft oder wiederhergestellt.");
  if (input.kind === "restore") {
    if (!confirmationMatches(input.confirm, instanceName))
      throw new HttpError(400, "Zur Bestätigung den Namen der Instanz oder WIEDERHERSTELLEN eingeben.");
    if (pendingRestore()) throw new HttpError(409, "Es ist schon eine Wiederherstellung vorgemerkt. Erst neu starten oder sie abbrechen.");
  }
  const entry = await pick(input.target, input.name);
  const job: BackupJob = {
    id: id(),
    kind: input.kind,
    target: input.target,
    name: entry.name,
    phase: "download",
    bytesDone: 0,
    bytesTotal: entry.bytes,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
    result: null,
  };
  globalThis.flowplanBackupJob = job;
  const done = work(job, entry, actorId);
  return { job, done };
}
// Waits for the job going on (tests).
export async function backupJobSettled() {
  while (running(globalThis.flowplanBackupJob)) await new Promise((done) => setTimeout(done, 20));
  return globalThis.flowplanBackupJob ?? null;
}

// ---- Restart ----

// "Jetzt neu starten" after a staged restore: only where something starts
// the server again (a container with its restart policy), with one process
// and outside cluster mode. Elsewhere the admin restarts it themselves.
export function restartAvailable(env: Record<string, string | undefined> = process.env) {
  if (clusterMode(env) || multiProcess(env)) return false;
  const method = installMethod(env).method;
  return method === "docker" || method === "podman" || method === "kubernetes";
}
// Ends the process gracefully (SIGTERM, as `docker stop`; modules/platform/cluster/
// runtime.ts), like the Litestream repair's restart. Answers first.
export async function restartForRestore(actorId: string, kill: () => void = () => process.kill(process.pid, "SIGTERM")) {
  if (!pendingRestore()) throw new HttpError(409, "Es ist keine Wiederherstellung vorgemerkt.");
  if (!restartAvailable()) throw new HttpError(409, "Der Server kann sich hier nicht selbst neu starten. Bitte den Container oder Dienst neu starten.");
  await audit(actorId, "instance.restore.restart", "", "");
  const timer = setTimeout(kill, 500);
  timer.unref?.();
}
