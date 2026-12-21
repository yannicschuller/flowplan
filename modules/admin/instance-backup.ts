import { errorMessage } from "@/modules/platform/error-message";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { snapshotDatabase } from "@/modules/platform/db-snapshot";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { open as openZip, type Entry } from "yauzl";
import { ZipFile } from "yazl";
import { SCHEMA_VERSION, id, sql } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { ForeignObjectsError, dumpSummary } from "@/modules/platform/pg-backup";
import type { Summary } from "@/modules/shared/restore-types";
import { localCacheMode, localUploadNames, openUploadStream } from "@/modules/platform/storage";
import { KEEP_UPLOADS } from "@/modules/platform/instance-restore-apply";

// Whole-instance backups for admins: a consistent SQLite copy, all uploads
// and a manifest, streamed as ZIP. Restores are validated and applied on
// the next start (see instance-restore-apply.ts).
export const INSTANCE_FORMAT = "flowplan-instance-1";
export const INSTANCE_ARCHIVE_LIMIT = 50 * 1024 * 1024 * 1024;
const dataDir = () => resolve(/*turbopackIgnore: true*/ process.env.FLOWPLAN_DATA_DIR || "./data");
const UPLOAD = /^uploads\/[A-Za-z0-9_-]{1,100}$/;

export async function instanceBackupStream() {
  const dir = dataDir(),
    tmp = resolve(dir, "tmp");
  mkdirSync(tmp, { recursive: true });
  const copy = resolve(tmp, `instance-${id()}.sqlite`);
  await snapshotDatabase(copy);
  const uploads = resolve(dir, "uploads");
  // Cache mode (cluster, S3_LOCAL_CACHE): the folder holds only part of the
  // files – every file confirmed in the bucket as well, each read from the
  // bucket when its turn comes, without filling the cache.
  const cached = localCacheMode();
  const files = cached
    ? await localUploadNames()
    : existsSync(uploads)
      ? readdirSync(uploads).filter((n) => /^[A-Za-z0-9_-]{1,100}$/.test(n))
      : [];
  const zip = new ZipFile();
  zip.addBuffer(
    Buffer.from(
      JSON.stringify({
        format: INSTANCE_FORMAT,
        createdAt: new Date().toISOString(),
        files: files.length,
      }),
    ),
    "manifest.json",
  );
  zip.addFile(copy, "flowplan.sqlite");
  for (const name of files)
    if (!cached) zip.addFile(resolve(uploads, name), `uploads/${name}`);
    else
      zip.addReadStreamLazy(`uploads/${name}`, {}, async (done) => {
        let stream: Readable | null;
        try {
          stream = await openUploadStream(name);
        } catch (error) {
          return done(error instanceof Error ? error : new Error(errorMessage(error) || `Datei ${name} nicht lesbar.`), Readable.from([]));
        }
        if (!stream) return done(new Error(`Datei ${name} weder lokal noch im Bucket.`), Readable.from([]));
        done(null, stream);
      });
  zip.end();
  const stream = zip.outputStream;
  if (!(stream instanceof Readable)) throw new TypeError("Invalid ZIP output stream");
  const cleanup = () => rmSync(copy, { force: true });
  stream.once("end", cleanup);
  stream.once("close", cleanup);
  stream.once("error", cleanup);
  return stream;
}

// The database of a backup must be intact, look like a Flowplan database
// and not come from a newer version (PRAGMA user_version, SCHEMA_VERSION in
// modules/platform/db.ts); an older one is brought up to date when it opens.
export function checkBackupDatabase(path: string) {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(path, { readOnly: true });
  } catch {
    throw new HttpError(400, "Die Sicherung enthält keine gültige Flowplan-Datenbank.");
  }
  try {
    // sqlite-only: the backup or moved file itself
    const check = db.prepare("PRAGMA integrity_check").get()!;
    if (Object.values(check)[0] !== "ok") throw new HttpError(400, "Die Datenbank der Sicherung ist beschädigt.");
    // sqlite-only
    const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
    if (version > SCHEMA_VERSION)
      throw new HttpError(400, "Die Sicherung stammt aus einer neueren Flowplan-Version. Bitte zuerst Flowplan auf diese Version aktualisieren.");
    const count = (table: string) => Number(db.prepare(`SELECT count(*) n FROM ${table}`).get()!.n);
    return {
      users: count("users"),
      workspaces: count("workspaces"),
      pages: count("pages"),
      schema: version,
    };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "Die Sicherung enthält keine gültige Flowplan-Datenbank.");
  } finally {
    db.close();
  }
}

// Summary: modules/shared/restore-types.ts, re-exported for its callers.
export type { Summary };
export function pendingRestore(): Summary | null {
  const file = resolve(dataDir(), "restore-pending", "READY");
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
export function cancelRestore() {
  rmSync(resolve(dataDir(), "restore-pending"), {
    recursive: true,
    force: true,
  });
}
// Unpacks and checks an uploaded instance backup; applied on restart.
export async function stageInstanceRestore(zipPath: string): Promise<Summary> {
  if (statSync(zipPath).size > INSTANCE_ARCHIVE_LIMIT)
    throw new HttpError(413, "Sicherung ist zu groß.");
  const dir = dataDir(),
    staging = resolve(dir, `restore-staging-${id()}`);
  mkdirSync(resolve(staging, "uploads"), { recursive: true });
  type Manifest = { format?: string; createdAt?: string; files?: number };
  let manifest: Manifest = {};
  let uploads = 0,
    database = false;
  try {
    await new Promise<void>((done, reject) =>
      openZip(
        zipPath,
        { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
        (error, zip) => {
          if (error) return reject(new HttpError(400, "Ungültige ZIP-Datei."));
          let failed = false;
          const fail = (cause: unknown) => {
            if (failed) return;
            failed = true;
            zip.close();
            reject(
              cause instanceof HttpError
                ? cause
                : new HttpError(400, "Beschädigte Sicherung."),
            );
          };
          const seen = new Set<string>();
          let unpacked = 0;
          zip.on("error", fail);
          zip.on("end", () => !failed && done());
          zip.on("entry", (entry: Entry) => {
            const name = entry.fileName;
            if (
              seen.has(name) ||
              entry.isEncrypted() ||
              !(
                name === "manifest.json" ||
                name === "flowplan.sqlite" ||
                UPLOAD.test(name)
              )
            )
              return fail(
                new HttpError(
                  400,
                  "Die Sicherung enthält unbekannte Einträge.",
                ),
              );
            seen.add(name);
            // Unpacked, too, at most as large as an archive may be (a ZIP
            // bomb does not fill the disk; validateEntrySizes holds entries
            // to their stated size).
            unpacked += entry.uncompressedSize;
            if (unpacked > INSTANCE_ARCHIVE_LIMIT)
              return fail(new HttpError(413, "Sicherung ist zu groß."));
            zip.openReadStream(entry, (err, stream) => {
              if (err) return fail(err);
              stream.on("error", fail);
              if (name === "manifest.json") {
                if (entry.uncompressedSize > 100_000)
                  return fail(new HttpError(400, "Ungültiges Manifest."));
                const chunks: Buffer[] = [];
                stream.on("data", (c: Buffer) => chunks.push(c));
                stream.once("end", () => {
                  try {
                    manifest = JSON.parse(
                      Buffer.concat(chunks).toString("utf8"),
                    );
                  } catch {
                    return fail(new HttpError(400, "Ungültiges Manifest."));
                  }
                  zip.readEntry();
                });
                return;
              }
              const out = createWriteStream(resolve(staging, name), {
                flags: "wx",
              });
              out.on("error", fail);
              out.once("finish", () => {
                if (name === "flowplan.sqlite") database = true;
                else uploads++;
                zip.readEntry();
              });
              stream.pipe(out);
            });
          });
          zip.readEntry();
        },
      ),
    );
    if (manifest.format !== INSTANCE_FORMAT || !database)
      throw new HttpError(400, "Keine Flowplan-Instanzsicherung.");
    const summary: Summary = {
      createdAt: String(manifest.createdAt || ""),
      ...checkBackupDatabase(resolve(staging, "flowplan.sqlite")),
      files: uploads,
    };
    writeFileSync(resolve(staging, "READY"), JSON.stringify(summary));
    cancelRestore();
    renameSync(staging, resolve(dir, "restore-pending"));
    return summary;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// pg_dump's custom format: a scheduled backup of a PostgreSQL instance.
export const PGDUMP_MAGIC = Buffer.from("PGDMP");
// Checks a pg_dump backup (modules/platform/pg-backup.ts): only into PostgreSQL, a
// Flowplan database, not from a newer version. Its counts and the files it
// refers to.
export async function checkDumpBackup(dump: string) {
  if (sql.name !== "postgres")
    throw new HttpError(
      400,
      "Diese Sicherung ist ein PostgreSQL-Dump (pg_dump) und lässt sich nur in einer Instanz mit PostgreSQL wiederherstellen. Für einen Wechsel zu SQLite: die Sicherung der gesamten Instanz (.zip) oder der Instanzumzug.",
    );
  let found: Awaited<ReturnType<typeof dumpSummary>>;
  try {
    found = await dumpSummary(dump);
  } catch (error) {
    // Functions, triggers, views … that Flowplan does not make: a restore
    // would not run them (modules/platform/pg-backup.ts restoreDump), but such a dump
    // was not made by Flowplan – refused before it is staged.
    if (error instanceof ForeignObjectsError) {
      console.error("Wiederherstellung: Dump mit fremden Objekten abgelehnt", error.message);
      throw new HttpError(400, "Die Sicherung enthält Datenbankobjekte, die Flowplan nicht selbst erstellt (etwa Funktionen oder Trigger), und wird deshalb nicht wiederhergestellt.");
    }
    console.error("Wiederherstellung: Dump nicht lesbar", errorMessage(error) || "Unknown error");
    throw new HttpError(400, "Die Sicherung enthält keine gültige Flowplan-Datenbank.");
  }
  if (found.version > SCHEMA_VERSION)
    throw new HttpError(400, "Die Sicherung stammt aus einer neueren Flowplan-Version. Bitte zuerst Flowplan auf diese Version aktualisieren.");
  return { checked: { users: found.users, workspaces: found.workspaces, pages: found.pages, schema: found.version }, fileIds: found.fileIds };
}
// Stages a scheduled backup of a PostgreSQL instance (flowplan-….dump,
// moved here from `dumpPath`) for Administration → Aus Sicherung
// wiederherstellen. Only the database: the files stay as they are (the
// dump refers to them by id; the bucket has them in cluster mode). It is
// applied like the instance backup – at the next start, in cluster mode by
// the leader (modules/platform/cluster/duties.ts) – by modules/platform/db-restore.ts: the state
// before is kept as a dump in pre-restore-…, and put back if the restore
// fails.
export async function stageDumpRestore(dumpPath: string, createdAt = ""): Promise<Summary> {
  const dir = dataDir(),
    staging = resolve(dir, `restore-staging-${id()}`);
  mkdirSync(staging, { recursive: true });
  try {
    const dump = resolve(staging, "flowplan.dump");
    renameSync(dumpPath, dump);
    const { checked } = await checkDumpBackup(dump);
    const summary: Summary = { createdAt, ...checked, files: 0 };
    writeFileSync(resolve(staging, "READY"), JSON.stringify(summary));
    cancelRestore();
    renameSync(staging, resolve(dir, "restore-pending"));
    return summary;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// Stages a scheduled backup of the database (flowplan-….sqlite, moved here
// from `sqlitePath`) for Administration → Speicher & Sicherung → the list
// of kept backups (modules/admin/backup-catalog.ts, #1390). Only the database: the
// files stay as they are (KEEP-UPLOADS; the backup refers to them by id).
// Applied like every restore at the next start: the database moves to
// pre-restore-…, on PostgreSQL modules/platform/db-restore.ts loads the file. `check`
// is the check of the database file (a worker thread in the catalogue).
export async function stageDatabaseRestore(
  sqlitePath: string,
  createdAt = "",
  check: (path: string) => Promise<Omit<Summary, "createdAt" | "files">> = async (path) => checkBackupDatabase(path),
): Promise<Summary> {
  const dir = dataDir(),
    staging = resolve(dir, `restore-staging-${id()}`);
  mkdirSync(staging, { recursive: true });
  try {
    const database = resolve(staging, "flowplan.sqlite");
    renameSync(sqlitePath, database);
    const checked = await check(database);
    const summary: Summary = { createdAt, ...checked, files: 0, databaseOnly: true };
    writeFileSync(resolve(staging, KEEP_UPLOADS), "");
    writeFileSync(resolve(staging, "READY"), JSON.stringify(summary));
    cancelRestore();
    renameSync(staging, resolve(dir, "restore-pending"));
    return summary;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
