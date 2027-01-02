// Scheduled backups: once a day a consistent copy of the database (VACUUM
// INTO; on PostgreSQL pg_dump, lib/backup-copy.ts). With S3 it goes to <prefix>/backups/ in the bucket, where the
// uploads are mirrored anyway; without S3 to backups/ in the data folder.
// The newest N copies are kept. Complements Litestream (continuous but
// only for the database) and the manual instance backup.
// With FLOWPLAN_ENCRYPTION_KEY the copy is encrypted (flowplan-….sqlite.enc,
// lib/encryption.ts), in the bucket and in the data folder alike. Daily, or
// hourly when Litestream is off and the encrypted copies replace it.
// An SFTP server (lib/sftp-backup.ts, #128) receives the same copy as well.
// Files deleted here stay in the bucket under .deleted/uploads/ as long as a
// kept backup may refer to them (lib/deleted-uploads.ts).
// One run at a time, across a cluster too (lib/run-lock.ts): "Back up now"
// while one is going on is refused (409), the worker skips its round.
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { storeFile } from "./move-file";
import { resolve } from "node:path";
import { one, run, CONTENT_IN_USE } from "./db";
import { instanceSettings } from "./instance-settings";
import { bucketFetch, putObject, storageConfig } from "./storage";
import { lastMarkdownExport, runMarkdownExports } from "./scheduled-markdown-export";
import { encryptionEnabled } from "./encryption";
import { backupName, beyondKeep, copyPath, databaseCopy, sweepCopies, sweepTemporary } from "./backup-copy";
import { DELETED_UPLOADS, oldestBackup, parseDeleted, purgeable } from "./deleted-uploads";
import { sendToSftp, sftpBackupActive, sftpBackupStatus, type SftpRun } from "./sftp-backup";
import { runDueSpaceGitExports } from "./space-git-export";
import { firstAccount } from "./local-auth";
import { leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";
import { acquireRun, isStale, readRun, type RunBase, RunBusyError } from "./run-lock";

const dataDir = () => resolve(/*turbopackIgnore: true*/ process.env.FLOWPLAN_DATA_DIR || "./data");
const DAY_MS = 86400_000;
const HOUR_MS = 3600_000;
// Plain and encrypted copies count alike when old ones are removed, SQLite
// copies and pg_dump archives as well (they sort by time all the same).
const BACKUP_NAME = /flowplan-[\d-]+\.(sqlite|dump)(\.enc)?$/;
const BACKUP_PART = /^flowplan-[\d-]+\.(sqlite|dump)(\.enc)?\.\d+\.part$/;

// ms: how long the run took (#1390; runs before that have none).
export type BackupRun = { at: number; target: "s3" | "local"; name: string; bytes: number; error: string | null; ms?: number };

async function lastRun(): Promise<BackupRun | null> {
  const row = await one<{ value: string }>("SELECT value FROM instance_state WHERE key='scheduledBackup'");
  return row ? (JSON.parse(row.value) as BackupRun) : null;
}
// The last runs, newest last (the start page's backup chart): the outcome
// and size of each, no more – kept next to the last run in instance_state.
export const BACKUP_RUNS_KEEP = 30;
export async function backupRuns(): Promise<BackupRun[]> {
  const row = await one<{ value: string }>("SELECT value FROM instance_state WHERE key='scheduledBackupRuns'");
  try {
    const runs = row ? (JSON.parse(row.value) as BackupRun[]) : [];
    if (Array.isArray(runs) && runs.length) return runs;
  } catch {}
  // Before this version only the last run was kept.
  const last = await lastRun();
  return last ? [last] : [];
}
async function remember(result: BackupRun) {
  const runs = [...(await backupRuns()).filter((r) => r.at !== result.at), result].sort((a, b) => a.at - b.at).slice(-BACKUP_RUNS_KEEP);
  await run(
    "INSERT INTO instance_state(key,value) VALUES('scheduledBackup',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    JSON.stringify(result),
  );
  await run(
    "INSERT INTO instance_state(key,value) VALUES('scheduledBackupRuns',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    JSON.stringify(runs.map(({ at, target, name, bytes, error, ms }) => ({ at, target, name, bytes, error, ms }))),
  );
}

// All keys under a prefix (1000 per page).
async function listBucket(prefix: string) {
  const keys: string[] = [];
  let token = "";
  for (let page = 0; page < 1000; page++) {
    const response = await bucketFetch(
      `?list-type=2&prefix=${encodeURIComponent(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`,
      { method: "GET" },
    );
    if (!response.ok) throw new Error(`Liste der Sicherungen: HTTP ${response.status}`);
    const xml = await response.text();
    keys.push(...[...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? "") : "";
    if (!token) break;
  }
  return keys;
}

// Delayed deletion in the bucket (lib/deleted-uploads.ts, lib/storage.ts
// moves deleted files to .deleted/uploads/): removes the copies moved before
// the oldest kept backup – and at least a day ago, Litestream's history in
// the same bucket reaches that far back – and those of files that are back.
async function purgeDeleted(prefix: string, oldest: number | null, now: number) {
  let purged = 0;
  for (const key of await listBucket(`${prefix}${DELETED_UPLOADS}/`)) {
    const copy = parseDeleted(key.slice(`${prefix}${DELETED_UPLOADS}/`.length));
    if (!copy) continue;
    const back = !!(await one(CONTENT_IN_USE, copy.file, copy.file, copy.file)) && !(await one("SELECT 1 FROM storage_queue WHERE key=?", copy.file));
    if (!back && !(purgeable(copy, oldest) && copy.at < now - DAY_MS)) continue;
    const response = await bucketFetch(key.slice(prefix.length), { method: "DELETE" });
    if (response.ok || response.status === 404) purged++;
  }
  return purged;
}

// The message with its cause: "fetch failed" alone hides the reset, TLS or
// timeout below it (#518).
export function errorText(error: unknown): string {
  const message = String((error as Error)?.message || error);
  const cause = (error as { cause?: unknown })?.cause;
  if (!cause) return message;
  const detail = String((cause as Error)?.message || (cause as { code?: string })?.code || cause);
  return detail && !message.includes(detail) ? `${message}: ${detail}` : message;
}

// The run going on (lib/run-lock.ts) and the step it is at: the copy of the
// database, its way to the bucket or into the folder, old copies going, the
// SFTP copy (which reports its own progress).
const RUN = "scheduledBackupRun";
export type BackupStep = "prepare" | "upload" | "cleanup" | "sftp";
type Progress = { trigger: "backup"; step: BackupStep };
export async function scheduledBackupRun(now = Date.now()): Promise<{ id: string; startedAt: number; step: BackupStep } | null> {
  const state = await readRun<Progress>(RUN, now);
  return state?.running ? { id: state.id, startedAt: state.startedAt, step: state.step ?? "prepare" } : null;
}
// `sftp`: the outcome of the same copy's SFTP transfer, null when there was
// none (no target, or its own run was going on).
export type BackupOutcome = BackupRun & { sftp: SftpRun | null };
export async function runScheduledBackup(now = Date.now()): Promise<BackupOutcome> {
  const lock = await acquireRun<Progress>(RUN, { trigger: "backup", step: "prepare" }, "Eine Sicherung läuft schon.");
  let result: BackupOutcome | null = null;
  try {
    result = await backupOnce(now, (step) => lock.update({ step }, true));
    return result;
  } finally {
    await lock.finish(result ? result.error : "Abgebrochen.").catch(() => {});
  }
}
async function backupOnce(now: number, at: (step: BackupStep) => void): Promise<BackupOutcome> {
  const started = Date.now();
  const keep = Math.max(1, (await instanceSettings()).backupKeep ?? 14);
  let name = backupName(now, false);
  // This run holds the lock: what an earlier, killed run left goes first.
  sweepCopies("scheduled");
  const copy = copyPath("scheduled");
  const config = storageConfig();
  let result: BackupRun;
  let sftp: SftpRun | null = null;
  let made: Awaited<ReturnType<typeof databaseCopy>> | null = null;
  try {
    made = await databaseCopy(now, copy);
    name = made.name;
    const { encrypted, bytes } = made;
    at("upload");
    if (config) {
      // In parts from the file (#1054): a database of some gigabytes went
      // up read into memory whole before.
      await putObject(config, name, copy, undefined, {
        folder: "backups",
        sealed: false,
        contentType: encrypted || made.format === "pg_dump" ? "application/octet-stream" : "application/vnd.sqlite3",
      }).catch((error) => {
        throw new Error(`Hochladen: ${(error as Error)?.message || error}`);
      });
      at("cleanup");
      const prefix = config.prefix ? `${config.prefix}/` : "";
      const keys = (await listBucket(`${prefix}backups/`)).filter((k) => BACKUP_NAME.test(k));
      const old = beyondKeep(keys, keep);
      for (const key of old) await bucketFetch(key.slice(prefix.length), { method: "DELETE" });
      // Not a failed backup when this does not work; the next run tries again.
      await purgeDeleted(prefix, oldestBackup(keys.filter((k) => !old.includes(k))), now).catch((error) =>
        console.error("Gelöschte Dateien im Bucket aufräumen fehlgeschlagen", (error as Error)?.message),
      );
      result = { at: now, target: "s3", name, bytes, error: null, ms: Date.now() - started };
    } else {
      const folder = resolve(dataDir(), "backups");
      mkdirSync(folder, { recursive: true });
      // Half a copy a killed run left (this run holds the lock).
      for (const file of readdirSync(folder).filter((f) => BACKUP_PART.test(f))) rmSync(resolve(folder, file), { force: true });
      // A copy, not a move, when the SFTP target below still sends this one.
      // A move that also works onto a mounted share (#161).
      await storeFile(copy, resolve(folder, name), { keep: await sftpBackupActive() });
      for (const file of beyondKeep(readdirSync(folder).filter((f) => BACKUP_NAME.test(f)), keep)) rmSync(resolve(folder, file));
      result = { at: now, target: "local", name, bytes, error: null, ms: Date.now() - started };
    }
  } catch (error) {
    result = { at: now, target: config ? "s3" : "local", name, bytes: 0, error: errorText(error).slice(0, 300), ms: Date.now() - started };
  }
  try {
    await remember(result);
    // The same copy also goes to the SFTP server when one is set up; its
    // outcome is recorded on its own (lib/sftp-backup.ts).
    if (made && existsSync(copy) && await sftpBackupActive()) {
      at("sftp");
      sftp = await sendToSftp(made, now);
    }
  } finally {
    if (existsSync(copy)) rmSync(copy);
  }
  return { ...result, sftp };
}

export async function scheduledBackupStatus() {
  const settings = await instanceSettings();
  return {
    enabled: settings.backupSchedule !== false,
    hourly: settings.backupInterval === "hourly",
    encrypted: (() => {
      try {
        return encryptionEnabled();
      } catch {
        return false;
      }
    })(),
    keep: settings.backupKeep ?? 14,
    target: storageConfig() ? ("s3" as const) : ("local" as const),
    last: await lastRun(),
    // One going on right now, here or on another instance.
    run: await scheduledBackupRun(),
    // The additional SFTP target (lib/sftp-backup.ts).
    sftp: await sftpBackupStatus(),
  };
}

// A run whose process was killed before it could record its outcome (the
// out-of-memory killer, a redeploy) is recorded as failed, at the time it
// started: the hour's pause after a failure then applies to it too. Before,
// a backup that killed its process was started again by the restarted
// process ten minutes later, and again, and again.
export const ABANDONED = "Abgebrochen: Der Flowplan-Prozess wurde während der Sicherung beendet (oft zu wenig Arbeitsspeicher). Nächster Versuch in einer Stunde.";
async function recordAbandoned(now: number) {
  const row = await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", RUN);
  let state: RunBase | null = null;
  try {
    state = row ? (JSON.parse(row.value) as RunBase) : null;
  } catch {}
  if (!state?.running || !isStale(state, now)) return;
  const last = await lastRun();
  if (last && last.at >= state.startedAt) return;
  await remember({ at: state.startedAt, target: storageConfig() ? "s3" : "local", name: "", bytes: 0, error: ABANDONED });
  console.warn(`Scheduled backup started ${new Date(state.startedAt).toISOString()} ended without an outcome; the next try waits an hour.`);
}

// Whether the next backup is due now.
export async function backupDue(now = Date.now()) {
  const status = await scheduledBackupStatus();
  if (!status.enabled) return false;
  // Not before the first account: a new instance pointed at the bucket of
  // an old one would put its empty copy next to the old backups – as the
  // newest, the one the setup restore picks – and push one of them out of
  // the kept ones.
  if (await firstAccount()) return false;
  await recordAbandoned(now);
  const last = await lastRun();
  if (last && now - last.at < (status.hourly ? HOUR_MS - 5 * 60_000 : DAY_MS) && !last.error) return false;
  return !(last?.error && now - last.at < 3600_000);
}

const runtime = globalThis as unknown as { flowplanBackupTimer?: ReturnType<typeof setInterval>; flowplanBackupBusy?: boolean };
// Checks every 10 minutes whether the next backup is due.
export function startBackupWorker() {
  if (runtime.flowplanBackupTimer) return;
  const tick = () => {
    sweepTemporary();
    return leaderDuty("scheduled-backup", round);
  };
  const round = async () => {
    // Cluster mode: the leader only (lib/cluster/leader.ts).
    if (runtime.flowplanBackupBusy || (await workersPaused())) return;
    runtime.flowplanBackupBusy = true;
    try {
      if (await backupDue()) {
        try {
          await runScheduledBackup();
        } catch (error) {
          // "Back up now" is running right now: this round is done by it.
          if (!(error instanceof RunBusyError)) throw error;
          console.warn("Scheduled backup skipped: a backup is already running.");
          return;
        }
        // The readable copy (Markdown, optionally into Git) comes along, once
        // a day also with hourly backups.
        const exported = await lastMarkdownExport();
        if (!exported || Date.now() - exported >= DAY_MS - 30 * 60_000)
          await runMarkdownExports().catch((error) => console.error("Markdown export failed", error));
      }
      // The Git export of spaces whose interval has passed, also when
      // backups are off (lib/space-git-export.ts).
      await runDueSpaceGitExports().catch((error) => console.error("Space Git export failed", error));
    } catch (error) {
      // Nothing here may become an unhandled rejection of the interval.
      console.error("Scheduled backup check failed", error);
    } finally {
      runtime.flowplanBackupBusy = false;
    }
  };
  runtime.flowplanBackupTimer = setInterval(() => void tick(), 10 * 60_000);
  runtime.flowplanBackupTimer.unref?.();
  setTimeout(() => void tick(), 60_000).unref?.();
}
