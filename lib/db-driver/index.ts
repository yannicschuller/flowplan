// The database of this instance, asynchronous (docs/architecture/database.md):
//
//   import { db } from "./db-driver";
//   const user = await db.one<User>("SELECT * FROM users WHERE id=?", id);
//   await db.tx(async () => { await db.run(…); await helper(); });
//
// SQLite unless DATABASE_URL=postgres://… is set. The synchronous helpers of
// lib/db.ts keep working next to it during the transition.
import { AsyncLocalStorage } from "node:async_hooks";
import { currentTx, dbContext, postgresSchema, postgresUrl, readerThread } from "./context";
import { createPostgresDb, postgresConnectionOptions, postgresPrepare, postgresTimeouts } from "./postgres";
import { createSqliteDb } from "./sqlite";
import type { Db, Param, Row } from "./types";

export type { Db, Param, Row, RunResult, TxOptions, Backend } from "./types";
export type { Dialect } from "./dialect";
export { foreignKeyViolation, uniqueViolation } from "./dialect";

const holder = globalThis as unknown as { flowplanAsyncDb?: Db; flowplanDbEpoch?: number };
export function database(): Db {
  if (holder.flowplanAsyncDb) return holder.flowplanAsyncDb;
  const url = postgresUrl();
  return (holder.flowplanAsyncDb = opened(
    url
      ? createPostgresDb(url, {
          schema: postgresSchema(),
          // A worker thread (lib/worker-pool.ts) runs one job at a time.
          max: readerThread() ? 2 : poolSize(),
          readOnly: readerThread(),
          prepare: postgresPrepare(),
          ...postgresTimeouts(),
          ...postgresConnectionOptions(),
          applicationName: applicationName(),
        })
      : createSqliteDb(),
  ));
}
// Connections per process (FLOWPLAN_PG_POOL, default 10). With several
// instances: instances × pool (+1 each for the leader election in cluster
// mode) must stay below the server's max_connections.
export const poolSize = () => Math.max(1, Math.min(500, Number(process.env.FLOWPLAN_PG_POOL) || 10));
// Shown in pg_stat_activity: which instance holds a connection.
const applicationName = () => `flowplan${process.env.FLOWPLAN_INSTANCE_ID ? `:${process.env.FLOWPLAN_INSTANCE_ID}` : ""}`;

// The first use of the database runs its opening steps (dbContext.hooks.open,
// lib/db.ts): on PostgreSQL what opening the SQLite file does (a staged
// restore is loaded, the object storage queue set up), on both the data
// steps (lib/data-steps.ts). Every call waits for that; the calls they
// make themselves do not.
// How far the opening steps are, for readiness (lib/cluster/health.ts): an
// instance is ready only once they are done; when they failed, it stays
// unready with the error (requests are still answered, as before).
export type OpeningState = { state: "pending" | "running" | "done" | "failed"; error?: string; since?: number };
const opening = globalThis as unknown as { flowplanOpening?: OpeningState };
export const openingState = (): OpeningState => opening.flowplanOpening ?? { state: "pending" };
// Starts the opening steps if nothing did yet (the readiness probe of a new
// instance) and returns their promise.
export function startOpening(): Promise<void> {
  return database().one("SELECT 1").then(
    () => undefined,
    () => undefined,
  );
}
function opened(inner: Db): Db {
  const store = new AsyncLocalStorage<boolean>();
  let ready: Promise<void> | null = null;
  let done = false;
  const wait = (): Promise<void> | null => {
    // The main thread opens the database; a worker thread only reads it.
    if (done || store.getStore() || currentTx() || readerThread()) return null;
    return (ready ??= store.run(true, async () => {
      opening.flowplanOpening = { state: "running", since: Date.now() };
      try {
        await dbContext.hooks.open?.(inner.backend);
        opening.flowplanOpening = { state: "done", since: Date.now() };
      } catch (error) {
        console.error("Database: opening steps failed", error);
        opening.flowplanOpening = { state: "failed", error: String((error as Error)?.message || error).slice(0, 300), since: Date.now() };
      } finally {
        done = true;
      }
    }));
  };
  const gate = <T>(fn: () => Promise<T>): Promise<T> => {
    const pending = wait();
    return pending ? pending.then(fn) : fn();
  };
  return {
    ...inner,
    backend: inner.backend,
    dialect: inner.dialect,
    one: (sql, ...params) => gate(() => inner.one(sql, ...params)),
    all: (sql, ...params) => gate(() => inner.all(sql, ...params)),
    run: (sql, ...params) => gate(() => inner.run(sql, ...params)),
    exec: (sql) => gate(() => inner.exec(sql)),
    tx: (fn, options) => gate(() => inner.tx(fn, options)),
    columns: (table) => gate(() => inner.columns(table)),
    inTransaction: () => inner.inTransaction(),
    close: () => inner.close(),
  } as Db;
}
// Ends the Postgres pool (scripts, tests); SQLite stays open.
// Counts the closings: values kept for the database open before
// (lib/cache-versions.ts) do not count for the one opened next (a restore).
export const databaseEpoch = () => holder.flowplanDbEpoch ?? 0;
export async function closeDatabase() {
  holder.flowplanDbEpoch = databaseEpoch() + 1;
  const current = holder.flowplanAsyncDb;
  holder.flowplanAsyncDb = undefined;
  await current?.close();
}

// The same as database(), as a value to import.
export const db: Db = {
  get backend() {
    return database().backend;
  },
  get dialect() {
    return database().dialect;
  },
  one: <T = Row>(sql: string, ...params: Param[]) => database().one<T>(sql, ...params),
  all: <T = Row>(sql: string, ...params: Param[]) => database().all<T>(sql, ...params),
  run: (sql, ...params) => database().run(sql, ...params),
  exec: (sql) => database().exec(sql),
  tx: (fn, options) => database().tx(fn, options),
  inTransaction: () => database().inTransaction(),
  columns: (table) => database().columns(table),
  close: () => closeDatabase(),
};

// The Postgres pool of this process, for the system view and the heartbeat
// (null on SQLite or before the first use).
export function poolStats(): { size: number; total: number; idle: number; waiting: number } | null {
  const current = holder.flowplanAsyncDb as (Db & { pool?: { totalCount: number; idleCount: number; waitingCount: number } }) | undefined;
  const pool = current?.pool;
  if (!pool) return null;
  return { size: poolSize(), total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
}
