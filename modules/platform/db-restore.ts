// A restore (or an instance move) on PostgreSQL. Backups are SQLite files
// on both databases (modules/platform/db-snapshot.ts); modules/platform/instance-restore-apply.ts
// swaps a staged one into the data folder before the database is used. On
// SQLite that file is the database. On PostgreSQL its content is loaded:
// the file is brought to this version's schema by the SQLite migrations,
// the current state is kept as a SQLite file next to the previous uploads
// (as the swapped-out database file is on SQLite), and in one transaction
// every table is emptied and filled from the file – foreign keys and
// triggers set aside meanwhile, identity sequences moved on. The search
// index is rebuilt afterwards.
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { z } from "zod";
import { existsSync, renameSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { SCHEMA_VERSION, all, lockFor, migrateFile, one, run, sql, transaction, untimed } from "./db";
import { db, type Param } from "./db-driver";
import { errorMessage } from "./error-message";
import { dumpDatabase, requireTool, restoreDump } from "@/modules/platform/pg-backup";
import { applyPendingRestore } from "@/modules/platform/instance-restore-apply";
import { pgSchemaJson } from "./db-driver/pg-schema-file";
import { ensurePostgresSchema } from "./db-driver/pg-schema";
import { foreignKeySql, quoteIdent } from "./db-driver/pg-ddl.mjs";

const ROWS_PER_INSERT = 200;

const SQLITE_FILES = ["", "-wal", "-shm"];

// `load`: the SQLite file into the database (tests on SQLite pass their own).
export async function restorePendingIntoPostgres(load: (path: string) => Promise<void> = loadSqliteFile) {
  const dir = resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data");
  if (!existsSync(resolve(dir, "restore-pending", "READY"))) return null;
  // A dump needs pg_dump, pg_restore and psql: without them it stays staged
  // (and is tried again at the next start) instead of being swapped in unused.
  if (existsSync(resolve(dir, "restore-pending", "flowplan.dump")))
    try {
      await requireTool("pg_restore");
      await requireTool("pg_dump");
      await requireTool("psql");
    } catch (error) {
      console.error("Wiederherstellung wartet:", errorMessage(error));
      return null;
    }
  const previous = applyPendingRestore(dir);
  if (!previous) return null;
  const dump = resolve(dir, "flowplan.dump");
  if (existsSync(dump)) {
    // A pg_dump archive (a scheduled backup of a PostgreSQL instance).
    await restorePgDump(dump, previous);
    rmSync(dump, { force: true });
  } else {
    // The state before, recoverable like the database file on SQLite – always
    // PostgreSQL's (#902). A SQLite file the data folder still held (from
    // before the switch to PostgreSQL, or left by an earlier version's
    // restore) is not that state: it is kept aside under another name.
    for (const ext of SQLITE_FILES) {
      const stray = resolve(previous, `flowplan.sqlite${ext}`);
      if (existsSync(stray)) renameSync(stray, resolve(previous, `leftover-flowplan.sqlite${ext}`));
    }
    await snapshotDatabase(resolve(previous, "flowplan.sqlite"));
    await load(resolve(dir, "flowplan.sqlite"));
    // Loaded: the file is not the database here and would be taken for the
    // state before by the next restore.
    for (const ext of SQLITE_FILES) rmSync(resolve(dir, `flowplan.sqlite${ext}`), { force: true });
  }
  console.log(`Instanz wiederhergestellt; vorheriger Stand in ${previous}`);
  return previous;
}

// A consistent copy of the whole database as a SQLite file, the format of
// instance backups, scheduled backups and instance moves. On SQLite that is
// VACUUM INTO. On PostgreSQL the same file is written from the data: the
// SQLite schema of this version (from the translated schema,
// modules/platform/db-driver/postgres-schema.json), every table copied in key order in
// one REPEATABLE READ transaction (a cursor per table, batches of rows:
// memory stays bounded for large instances), then indexes and triggers, the schema
// version; the search index is rebuilt by the instance that opens the file.
// So a backup taken on PostgreSQL restores on SQLite and vice versa
// (scripts/db-migrate.mjs does the same for whole instances).
// (Moved here from modules/platform/db-snapshot.ts, which re-exports it: the
// restore loads what the snapshot writes.)
// Rows per round trip (documents can be large: a few hundred at a time).
const BATCH = 500;
export async function snapshotDatabase(path: string) {
  if (sql.name === "sqlite") {
    await run(`VACUUM INTO '${path.replaceAll("'", "''")}'`); // sqlite-only
    return;
  }
  const schema = pgSchemaJson();
  const file = new DatabaseSync(path);
  try {
    file.exec("PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=OFF;"); // sqlite-only: the file
    for (const o of schema.sqlite.filter((x) => x.type === "table")) file.exec(o.sql);
    const sqliteTables = new Set(schema.sqlite.filter((x) => x.type === "table").map((x) => x.name));
    await transaction(async () => {
      await run("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await untimed();
      for (const t of schema.tables) {
        // The search index is rebuilt from the data (search_state below).
        // So is the cells' search (#1170, modules/databases/cell-search.ts), with its state.
        if (t.name === "search_index" || t.name === "cell_search" || !sqliteTables.has(t.name)) continue;
        const cols = t.columns.map((c) => c.name);
        const insert = file.prepare(`INSERT INTO "${t.name}"(${cols.map((c) => `"${c}"`).join(",")}) VALUES(${cols.map(() => "?").join(",")})`);
        const key = t.primaryKey.length ? t.primaryKey : cols;
        // A cursor of the snapshot transaction: the rows come in batches,
        // whatever the size of the table (bounded memory), in key order.
        await db.exec(`DECLARE fp_snapshot NO SCROLL CURSOR FOR SELECT ${cols.map(quoteIdent).join(",")} FROM ${quoteIdent(t.name)} ORDER BY ${key.map(quoteIdent).join(",")}`);
        for (;;) {
          const rows = await all<Record<string, Param>>(`FETCH ${BATCH} FROM fp_snapshot`);
          if (!rows.length) break;
          file.exec("BEGIN");
          for (const row of rows) insert.run(...cols.map((c) => value(row[c])));
          file.exec("COMMIT");
          if (rows.length < BATCH) break;
        }
        await db.exec("CLOSE fp_snapshot");
      }
    });
    for (const o of schema.sqlite.filter((x) => x.type !== "table")) file.exec(o.sql);
    file.exec(`DELETE FROM search_state; PRAGMA user_version=${schema.sqliteVersion}`); // sqlite-only: the file
  } finally {
    file.close();
  }
}
const value = (v: Param | undefined) => (v === undefined ? null : Buffer.isBuffer(v) ? new Uint8Array(v) : v);

// A dump's rows into the instance's schema, made anew from this version's
// schema in the same transaction (modules/platform/pg-backup.ts restoreDump: nothing
// but the rows of the dump is run). The state before is kept as a dump in
// `previous` and put back should the restore fail – loaded the same way,
// without the check for objects Flowplan does not make (it is this
// instance's own state). Then the schema gets this version's rows (seed,
// version; the data steps follow at the opening) and the search index is
// rebuilt.
export async function restorePgDump(path: string, previous: string) {
  const before = resolve(previous, "flowplan.dump");
  if (!existsSync(before)) await dumpDatabase(before);
  try {
    await restoreDump(path, { newestVersion: SCHEMA_VERSION });
  } catch (error) {
    console.error("Wiederherstellung fehlgeschlagen, der vorherige Stand wird zurückgeholt:", errorMessage(error));
    await restoreDump(before, { newestVersion: Number.MAX_SAFE_INTEGER, strict: false });
    await afterDumpRestore();
    throw error;
  }
  await afterDumpRestore();
}
async function afterDumpRestore() {
  await ensurePostgresSchema(db, pgSchemaJson());
  await run("DELETE FROM search_state");
  // The cells' search (#1170) is built anew from the restored records.
  await run("DELETE FROM cell_search");
}

function restoreParam(value: SQLOutputValue): Param {
  if (!isSqliteParam(value)) throw new RangeError("Unexpected bigint from SQLite in default number mode");
  return value;
}
function isSqliteParam(value: SQLOutputValue): value is Exclude<SQLOutputValue, bigint> {
  return z.util.getParsedType(value) !== "bigint";
}

export async function loadSqliteFile(path: string) {
  const schema = pgSchemaJson();
  const file = new DatabaseSync(path);
  try {
    migrateFile(file);
    const tables = schema.tables.filter((t) => t.name !== "search_index" && t.name !== "cell_search");
    const names = tables.map((t) => quoteIdent(t.name));
    await transaction(async () => {
      await untimed();
      // Cluster mode: one restore at a time, whichever instance staged it.
      await lockFor("flowplan:restore");
      // Foreign keys go while the tables are refilled (parents and children
      // in any order) and come back checked; triggers would fire per row.
      const fks = await all<{ tbl: string; conname: string }>(
        "SELECT conrelid::regclass::text AS tbl,conname FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND contype='f'",
      );
      for (const fk of fks) await run(`ALTER TABLE ${fk.tbl} DROP CONSTRAINT ${quoteIdent(fk.conname)}`);
      for (const name of names) await run(`ALTER TABLE ${name} DISABLE TRIGGER USER`);
      await run(`TRUNCATE ${names.join(",")}`);
      for (const t of tables) {
        const have = new Set(file.prepare(`PRAGMA table_info("${t.name}")`).all().map((c) => c.name)); // sqlite-only
        const cols = t.columns.filter((c) => have.has(c.name));
        if (!cols.length) continue;
        // Row by row from the file, a few hundred per INSERT: memory stays
        // bounded however large the backup is.
        const insert = (part: Record<string, SQLOutputValue>[]) =>
          run(
            `INSERT INTO ${quoteIdent(t.name)}(${cols.map((c) => quoteIdent(c.name)).join(",")}) OVERRIDING SYSTEM VALUE VALUES ${part.map(() => `(${cols.map(() => "?").join(",")})`).join(",")}`,
            ...part.flatMap((row) => cols.map((c) => restoreParam(row[c.name] ?? null))),
          );
        let part: Record<string, SQLOutputValue>[] = [];
        for (const row of file.prepare(`SELECT ${cols.map((c) => `"${c.name}"`).join(",")} FROM "${t.name}"`).iterate()) {
          part.push(row);
          if (part.length === ROWS_PER_INSERT) {
            await insert(part);
            part = [];
          }
        }
        if (part.length) await insert(part);
        for (const c of t.columns.filter((x) => x.identity))
          await run(
            `SELECT setval(pg_get_serial_sequence(?,?), COALESCE((SELECT max(${quoteIdent(c.name)}) FROM ${quoteIdent(t.name)}),0)+1, false)`,
            quoteIdent(t.name),
            c.name,
          );
      }
      for (const name of names) await run(`ALTER TABLE ${name} ENABLE TRIGGER USER`);
      for (const t of tables) for (const fk of t.foreignKeys) await run(foreignKeySql(t, fk));
      // Built again from the restored data: the search index, pgvector's
      // table (modules/platform/vector-store.ts, filled in at the next opening).
      await run("DELETE FROM search_index");
      await run("DELETE FROM search_state");
      await run("DELETE FROM cell_search");
      if (await one("SELECT to_regclass('ai_embedding_vectors') t WHERE to_regclass('ai_embedding_vectors') IS NOT NULL")) await run("TRUNCATE ai_embedding_vectors");
    });
  } finally {
    file.close();
  }
}
