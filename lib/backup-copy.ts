// What the scheduled backups share (lib/scheduled-backup.ts for S3 and the
// data folder, lib/sftp-backup.ts for SFTP): the consistent copy of the
// database (encrypted with FLOWPLAN_ENCRYPTION_KEY), its name and which old
// copies go. SQLite: VACUUM INTO, flowplan-….sqlite. PostgreSQL: pg_dump in
// its custom format, flowplan-….dump (lib/pg-backup.ts) – restored with
// pg_restore on PostgreSQL; without the client tools, or with
// FLOWPLAN_BACKUP_FORMAT=sqlite, the portable SQLite copy as on SQLite
// (lib/db-snapshot.ts; restores on either database).
import { snapshotDatabase } from "./db-snapshot";
import { dumpDatabase, pgDumpAvailable } from "./pg-backup";
import { sql } from "./db";
import { createReadStream, createWriteStream, mkdirSync, readdirSync, renameSync, rmSync, statSync, statfsSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { resolve } from "node:path";
import { id, one, run } from "./db";
import { encryptionEnabled, sealStream } from "./encryption";
import { retryWhenBusy } from "./worker-pool";

const dataDir = () => resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data");
// A backup file of its own (flowplan-2026-11-06-03-00.sqlite[.enc], on
// PostgreSQL flowplan-2026-11-06-03-00.dump[.enc]).
export const BACKUP_FILE = /^flowplan-[\d-]+\.(sqlite|dump)(\.enc)?$/;
export type BackupFormat = "sqlite" | "pg_dump";
export const backupName = (now: number, encrypted: boolean, format: BackupFormat = "sqlite") =>
  `flowplan-${new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.${format === "pg_dump" ? "dump" : "sqlite"}${encrypted ? ".enc" : ""}`;
// pg_dump on PostgreSQL when its tools are there (and not switched off).
export async function backupFormat(): Promise<BackupFormat> {
  if (sql.name === "sqlite" || /^sqlite$/i.test(process.env.FLOWPLAN_BACKUP_FORMAT || "")) return "sqlite";
  if (await pgDumpAvailable()) return "pg_dump";
  console.warn("Backups: pg_dump is missing – the scheduled backup is a SQLite copy (install the PostgreSQL client tools or set FLOWPLAN_PG_BIN).");
  return "sqlite";
}

// The names sort by time; everything but the newest `keep` goes.
export function beyondKeep(names: string[], keep: number) {
  const sorted = [...names].sort();
  return sorted.slice(0, Math.max(0, sorted.length - Math.max(1, keep)));
}

// Where the next copy goes (<data>/tmp); the caller removes it, also when
// databaseCopy fails halfway. The owner (the run that holds the copy, see
// lib/run-lock.ts) is part of the name, so that run can sweep what an
// earlier run of its own left behind.
export type CopyOwner = "scheduled" | "sftp";
const tmpDir = () => resolve(dataDir(), "tmp");
export function copyPath(owner: CopyOwner = "scheduled") {
  const tmp = tmpDir();
  mkdirSync(tmp, { recursive: true });
  return resolve(tmp, `backup-${owner}-${id()}.sqlite`);
}

// Copies a run left behind when its process was killed in the middle (the
// out-of-memory killer, a redeploy): its own `finally` never ran. Called by
// the owner while it holds its run, so no copy of a run still going on is
// touched. Copies named before the owner was part of the name go too once
// they are an hour old. Each one is as big as the database – a process that
// was killed again and again filled a disk with them.
const LEGACY_COPY = /^backup-[0-9a-f-]{36}\.sqlite(\.enc)?$/;
const LEGACY_AGE_MS = 3600_000;
export function sweepCopies(owner: CopyOwner, now = Date.now()) {
  const swept: string[] = [];
  let names: string[];
  try {
    names = readdirSync(tmpDir());
  } catch {
    return swept;
  }
  for (const name of names) {
    const path = resolve(tmpDir(), name);
    try {
      const mine = name.startsWith(`backup-${owner}-`) && /\.sqlite(\.enc|-journal)?$/.test(name);
      const legacy = LEGACY_COPY.test(name) && now - statSync(path).mtimeMs > LEGACY_AGE_MS;
      if (!mine && !legacy) continue;
      rmSync(path, { force: true });
      swept.push(name);
    } catch {}
  }
  if (swept.length) console.warn(`Backups: removed ${swept.length} copies an interrupted backup left in tmp.`);
  return swept;
}

// What a killed process left in <data>/tmp of an instance backup, an
// uploaded archive or an unpacked one: gone after a day, longer than any of
// them is written or read for. Every process sweeps (in a cluster each has
// a folder of its own).
const LEFT = /^(instance-[0-9a-f-]{36}\.sqlite(-journal)?|instance-upload-[0-9a-f-]{36}\.zip(\.plain)?|upload-[0-9a-f-]{36}\.zip|archive-[0-9a-f-]{36})$/;
export function sweepTemporary(now = Date.now()) {
  const swept: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(tmpDir());
  } catch {}
  for (const name of names.filter((n) => LEFT.test(n)))
    try {
      const path = resolve(tmpDir(), name);
      if (now - statSync(path).mtimeMs < 86_400_000) continue;
      rmSync(path, { recursive: true, force: true });
      swept.push(name);
    } catch {}
  if (swept.length) console.warn(`Backups: removed ${swept.length} temporary files of interrupted downloads and uploads.`);
  return swept;
}

// Room for the copy before it is made: the database's size, twice when the
// copy is sealed (the plain copy and the sealed one exist for a moment),
// plus a margin. Unknown sizes (PostgreSQL, an unreadable volume) never
// refuse.
const MARGIN = 256 * 1024 * 1024;
export function roomForCopy(databaseBytes: number | null, encrypted: boolean, free: number | null) {
  if (databaseBytes == null || free == null) return true;
  return free >= databaseBytes * (encrypted ? 2 : 1) + MARGIN;
}
async function databaseSize(): Promise<number | null> {
  if (sql.name !== "sqlite") return null;
  try {
    const row = await one<{ n: number }>("SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()"); // sqlite-only
    return row ? Number(row.n) : null;
  } catch {
    return null;
  }
}
function freeBytes(): number | null {
  try {
    mkdirSync(tmpDir(), { recursive: true });
    const s = statfsSync(tmpDir());
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}
const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1).replace(".", ",")} GB`;
// A consistent copy of the database, encrypted when a key is set.
export async function databaseCopy(now: number, copy: string) {
  // Fails before anything is written when the key is wrong.
  const encrypted = encryptionEnabled();
  const format = await backupFormat();
  const size = await databaseSize();
  const free = freeBytes();
  if (!roomForCopy(size, encrypted, free))
    throw new Error(`Zu wenig Speicherplatz für die Kopie: ${gb(free!)} frei, nötig sind etwa ${gb(size! * (encrypted ? 2 : 1) + MARGIN)}.`);
  if (format === "pg_dump") await dumpDatabase(copy);
  // The worker threads all taken: a backup waits rather than fails.
  else await retryWhenBusy(() => snapshotDatabase(copy));
  // Sealed as a stream (#1054): the copy is the whole database – read
  // into memory and sealed there it took twice its size for a moment.
  if (encrypted) {
    const sealed = `${copy}.enc`;
    try {
      await pipeline(createReadStream(copy), sealStream(), createWriteStream(sealed, { mode: 0o600 }));
      renameSync(sealed, copy);
    } finally {
      rmSync(sealed, { force: true });
    }
  }
  return { copy, name: backupName(now, encrypted, format), encrypted, format, bytes: statSync(copy).size };
}
