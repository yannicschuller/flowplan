// The query builder (Drizzle, PostgreSQL dialect) over the platform's own
// database layer (docs/research/drizzle-feasibility.md):
//
//   import { orm, changes } from "@/modules/platform/orm";
//   import { cardStatesTable } from "@/modules/study/db-schema/card-states";
//   const rows = await orm.select().from(cardStatesTable).where(eq(cardStatesTable.user_id, id));
//   const n = await changes(orm.delete(cardStatesTable).where(…));
//
// Drizzle only builds SQL. Every statement runs through `database()`
// (modules/platform/db-driver): the transaction of the caller (db.tx(),
// found through AsyncLocalStorage), the statement caches, the retry of
// read-only statements after a lost connection, the write tracking of the
// memoized reads and the notification hook all stay as they are. Never use
// Drizzle's own `transaction()` (the proxy refuses it): use `db.tx()`.
//
// The SQL is PostgreSQL's (the fork runs on PostgreSQL only). On SQLite –
// the default test suite and the browser build – it goes through
// `sqliteText()`: numbered parameters, no row locks, no DEFAULT in VALUES.
// That is a bridge for the tests, not a second dialect: a row lock inside
// the statement or an insert's DEFAULTs it cannot leave out are refused
// with an error that says so; anything else it does not translate fails on
// SQLite with SQLite's syntax error. It reads the SQL with sql-scan.ts.
import { DrizzleQueryError, type Query } from "drizzle-orm";
import { z } from "zod";
import { PgPreparedQuery } from "drizzle-orm/pg-core";
import { drizzle, type RemoteCallback } from "drizzle-orm/pg-proxy";
import { database, type Param } from "./db-driver";
import { code, next, tuple } from "./sql-scan";
import { RECORD_WRITE, activityScope } from "./row-activity-context";

type Built = { toSQL(): Query };

function isScalar(value: Query["params"][number]): value is string | number {
  if (Number.isNaN(value)) return true;
  if (z.util.isObject(value) || Array.isArray(value)) return false;
  const kind = z.util.getParsedType(value);
  return kind === "string" || kind === "number";
}

// A Drizzle parameter as the platform takes it.
export function param(value: Query["params"][number]): Param {
  if (value === null || value === undefined) return null;
  if (value === true || value === false) return value ? 1 : 0;
  if (value instanceof Uint8Array || isScalar(value)) return value;
  const kind = z.util.isObject(value) || Array.isArray(value) ? "object" : z.util.getParsedType(value);
  throw new Error(`Unsupported query parameter (${kind}): use text, a number, null or bytes`);
}

// The statement for the database in use.
function statement(sql: string, params: Query["params"]): [string, Param[]] {
  const db = database();
  return [db.backend === "sqlite" ? sqliteText(sql) : sql, params.map(param)];
}

// Drizzle wraps a failing statement in DrizzleQueryError, whose message
// lists the bound values (tokens, emails); route handlers log it. The raw
// layer threw the database's own error: rethrow that (its `cause`).
type CachedQuery = (sql: string, params: Query["params"], execute: () => ReturnType<RemoteCallback>) => ReturnType<RemoteCallback>;
function hasQueryCache(query: typeof PgPreparedQuery.prototype): query is typeof PgPreparedQuery.prototype & { queryWithCache: CachedQuery } {
  return "queryWithCache" in query && z.function().safeParse(query.queryWithCache).success;
}
const preparedQuery = PgPreparedQuery.prototype;
if (!hasQueryCache(preparedQuery)) throw new Error("Drizzle query error handling unavailable");
const queryWithCache = preparedQuery.queryWithCache;
preparedQuery.queryWithCache = async function (...args) {
  try {
    return await queryWithCache.apply(this, args);
  } catch (e) {
    throw e instanceof DrizzleQueryError && e.cause ? e.cause : e;
  }
};

export const orm = drizzle(async (sql, params, method) => {
  const [text, values] = statement(sql, params);
  // "all": a query with fields (select, returning), read by position;
  // "execute": a write without RETURNING or raw orm.execute(sql`…`).
  const query = async () => ({ rows: method === "all" ? await database().values(text, ...values) : await database().all(text, ...values) });
  // A record write of an import, an automation, a restore …: its notes for
  // the activity (#1091) say so, as with run() in modules/platform/db.ts.
  const scope = RECORD_WRITE.test(text) ? activityScope() : undefined;
  return scope ? await stampedRecordWrite(scope, query) : await query();
});
async function stampedRecordWrite<T>(scope: NonNullable<ReturnType<typeof activityScope>>, query: () => Promise<T>): Promise<T> {
  const before = Number((await database().one<{ n: number | null }>("SELECT MAX(id) n FROM row_activity_queue"))?.n ?? 0);
  const result = await query();
  await database().run(
    "UPDATE row_activity_queue SET via=?,editor=CASE WHEN ? THEN ? ELSE editor END WHERE id>? AND via IS NULL",
    JSON.stringify(scope.via),
    scope.by === undefined ? 0 : 1,
    scope.by ?? null,
    before,
  );
  return result;
}

// A statement prepared once, on its first use, for hot paths where building
// the SQL each time costs more than running it: `const q = prepared(() =>
// orm.select(…).where(eq(t.id, sql.placeholder("id"))).prepare("name"))`,
// then `await q().execute({ id })`. Never at module load: modules that
// orm.ts itself reaches (db.ts imports half the app) would read `orm`
// before it is initialised.
export function prepared<T>(build: () => T): () => T {
  let query: T | undefined;
  return () => (query ??= build());
}

// Runs a write and returns the number of rows it touched (Drizzle's proxy
// gives no row count).
export async function changes(query: Built): Promise<number> {
  const { sql, params } = query.toSQL();
  const [text, values] = statement(sql, params);
  const write = () => database().run(text, ...values);
  const scope = RECORD_WRITE.test(text) ? activityScope() : undefined;
  return (scope ? await stampedRecordWrite(scope, write) : await write()).changes;
}

// ---- PostgreSQL SQL from Drizzle on SQLite (tests and the browser build) ----

const translated = new Map<string, string>();
const TRANSLATED_MAX = 1000;
export function sqliteText(sql: string): string {
  let out = translated.get(sql);
  if (out !== undefined) return out;
  out = withoutDefaults(withoutLocks(numbered(sql)));
  if (translated.size >= TRANSLATED_MAX) translated.clear();
  translated.set(sql, out);
  return out;
}

// `$1` → `?1` (SQLite binds `$1` by name, not by position), outside
// strings (dollar-quoted ones too), quoted names and comments.
function numbered(sql: string): string {
  const scanned = code(sql);
  let out = "";
  for (let i = 0; i < sql.length; i++) out += scanned[i] === "$" && /\d/.test(scanned[i + 1] ?? "") ? "?" : sql[i];
  return out;
}

// A trailing row lock (`for update`, `for share … skip locked`), before an
// optional semicolon, outside strings, quoted names and comments: SQLite
// has one writer at a time, like the dialect's forUpdate() (dialect.ts). A
// lock anywhere else (in a subquery) is refused.
const LOCK_WORDS = String.raw`\bfor\s+(?:update|no\s+key\s+update|share|key\s+share)\b`;
const LOCK = new RegExp(String.raw`\s+${LOCK_WORDS}(?:\s+of\s+[\w", ]+)?(?:\s+(?:nowait|skip\s+locked))?\s*(;)?\s*$`, "i");
const ANY_LOCK = new RegExp(LOCK_WORDS, "i");
function withoutLocks(sql: string): string {
  const scanned = code(sql);
  const lock = LOCK.exec(scanned);
  const kept = lock ? scanned.slice(0, lock.index) : scanned;
  if (ANY_LOCK.test(kept)) throw new Error(`A row lock that is not at the end of the statement; SQLite cannot take it: ${sql.slice(0, 200)}`);
  return lock ? sql.slice(0, lock.index) + (lock[1] ?? "") : sql;
}

// Drizzle lists every column of the table in an INSERT and writes `default`
// for the ones without a value; SQLite has no DEFAULT in VALUES. In a
// single-row insert those columns are left out, so SQLite applies its own
// defaults; with several rows they must have the same columns left out,
// and at least one column must have a value.
const INSERT = /^insert into ("(?:[^"]|"")+") \(/i;
function withoutDefaults(sql: string): string {
  const head = INSERT.exec(sql);
  if (!head || !/\bdefault\b/i.test(code(sql))) return sql;
  const columns = tuple(sql, head[0].length - 1);
  const valuesAt = next(sql, columns.end + 1);
  if (!/^values\b/i.test(sql.slice(valuesAt, valuesAt + 7))) return sql;
  const rows: string[][] = [];
  let end = valuesAt + 6;
  for (let at = next(sql, end); ; ) {
    const row = tuple(sql, at);
    rows.push(row.items);
    end = row.end + 1;
    const comma = next(sql, end);
    if (sql[comma] !== ",") break;
    at = next(sql, comma + 1);
    if (sql[at] !== "(") throw new Error(`A row list of an insert that SQLite's bridge cannot translate: ${sql.slice(0, 200)}`);
  }
  const isDefault = (v: string) => /^default$/i.test(v);
  const drop = columns.items.map((_, i) => isDefault(rows[0][i]));
  if (!drop.some(Boolean)) return sql;
  if (rows.some((row) => row.some((v, i) => isDefault(v) !== drop[i])))
    throw new Error(`A multi-row insert leaves out different columns per row; SQLite cannot take it: ${sql.slice(0, 200)}`);
  const keep = <T>(items: T[]) => items.filter((_, i) => !drop[i]);
  const tail = sql.slice(end);
  if (drop.every(Boolean)) {
    // DEFAULT VALUES inserts one row; PostgreSQL inserts one per tuple.
    if (rows.length > 1) throw new Error(`A multi-row insert of only defaults; SQLite cannot take it: ${sql.slice(0, 200)}`);
    return `insert into ${head[1]} default values${tail}`;
  }
  return `insert into ${head[1]} (${keep(columns.items).join(", ")}) values ${rows.map((row) => `(${keep(row).join(", ")})`).join(", ")}${tail}`;
}
