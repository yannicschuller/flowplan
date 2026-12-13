import { AsyncLocalStorage } from "node:async_hooks";
import { currentTx, dbContext, postgresSchema, postgresUrl, readerThread } from "./context";
import { isDataStepsNotRegistered } from "../data-steps-provider";
import { createPostgresDb, postgresConnectionOptions, postgresPrepare, postgresTimeouts } from "./postgres";
import type { Db, Row } from "./types";
import { driverError } from "./dialect";

const holder: typeof globalThis & { flowplanAsyncDb?: Db; flowplanDbEpoch?: number } = globalThis;
export function getDatabase(createSqliteDb: () => Db): Db {
  if (holder.flowplanAsyncDb) return holder.flowplanAsyncDb;
  const url = postgresUrl();
  return (holder.flowplanAsyncDb = opened(
    url
      ? createPostgresDb(url, {
          schema: postgresSchema(),
          // A worker thread (modules/platform/worker-pool.ts) runs one job at a time.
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
// modules/platform/db.ts): on PostgreSQL what opening the SQLite file does (a staged
// restore is loaded, the object storage queue set up), on both the data
// steps (modules/api/data-steps.ts). Every call waits for that; the calls they
// make themselves do not.
// How far the opening steps are, for readiness (modules/platform/cluster/health.ts): an
// instance is ready only once they are done; when they failed, it stays
// unready with the error (requests are still answered, as before) until a
// retry succeeds: OPENING_RETRY_MS after a failure (doubling up to a minute)
// a timer, or the next query, runs the opening again, and queries wait for
// it like for the first one. A database that did not accept connections yet
// (the app started before PostgreSQL, a database restart) otherwise left
// the schema and the data steps undone until the process restarted. Data
// steps that are not registered (modules/platform/data-steps-registry.ts)
// fail every query on that database handle instead; the handle does not try
// the opening again (closeDatabase() drops it, the next one opens anew).
export type OpeningState = { state: "pending" | "running" | "done" | "failed"; error?: string; since?: number };
const opening: typeof globalThis & { flowplanOpening?: OpeningState } = globalThis;
export const openingState = (): OpeningState => opening.flowplanOpening ?? { state: "pending" };
const OPENING_RETRY_MS = 2000;
const OPENING_RETRY_MAX_MS = 60_000;
export async function waitForProbe(probe: Promise<Row | undefined>) {
  try {
    await probe;
  } catch {
    return;
  }
}

function opened(inner: Db): Db {
  const store = new AsyncLocalStorage<boolean>();
  let ready: Promise<void> | null = null;
  let done = false;
  // After a failed opening: when it may run again (0: no retry due), and
  // how many failed in a row (for the backoff).
  let retryAt = 0;
  let failures = 0;
  let closed = false;
  const wait = (): Promise<void> | null => {
    // The main thread opens the database; a worker thread only reads it.
    if (store.getStore() || currentTx() || readerThread()) return null;
    if (done) {
      if (!retryAt || Date.now() < retryAt || closed) return null;
      retryAt = 0;
      done = false;
      ready = null;
    }
    return (ready ??= store.run(true, async () => {
      opening.flowplanOpening = { state: "running", since: Date.now() };
      // An entry point that did not register the data steps: the opening
      // stays failed and not done, and its rejection stays cached, so every
      // query on this handle rejects with that error, also after a late
      // registration (a bug of the entry point, not a state to recover from).
      // closeDatabase()/reopenDatabase() drop the handle; the next one has an
      // opening of its own.
      let unregistered = false;
      try {
        await dbContext.hooks.open?.(inner.backend);
        opening.flowplanOpening = { state: "done", since: Date.now() };
        failures = 0;
      } catch (error) {
        unregistered = isDataStepsNotRegistered(error);
        if (!unregistered) console.error("Database: opening steps failed", error);
        opening.flowplanOpening = { state: "failed", error: String(driverError(error)?.message || error).slice(0, 300), since: Date.now() };
        if (unregistered) throw error;
        const delay = Math.min(OPENING_RETRY_MAX_MS, OPENING_RETRY_MS * 2 ** failures++);
        retryAt = Date.now() + delay;
        // Also without traffic: a query of its own starts the retry (it
        // fails or succeeds like any other; the opening reports itself),
        // outside this opening's context, which the gate lets through.
        setTimeout(() => store.exit(() => waitForProbe(gate(() => inner.one("SELECT 1")))), delay).unref?.();
      } finally {
        if (!unregistered) done = true;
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
    values: (sql, ...params) => gate(() => inner.values(sql, ...params)),
    run: (sql, ...params) => gate(() => inner.run(sql, ...params)),
    exec: (sql) => gate(() => inner.exec(sql)),
    tx: (fn, options) => gate(() => inner.tx(fn, options)),
    columns: (table) => gate(() => inner.columns(table)),
    inTransaction: () => inner.inTransaction(),
    close: () => {
      closed = true;
      return inner.close();
    },
  };
}
// Ends the Postgres pool (scripts, tests); SQLite stays open.
// Counts the closings: values kept for the database open before
// (modules/platform/cache-versions.ts) do not count for the one opened next (a restore).
export const databaseEpoch = () => holder.flowplanDbEpoch ?? 0;
export async function closeDatabase() {
  holder.flowplanDbEpoch = databaseEpoch() + 1;
  const current = holder.flowplanAsyncDb;
  holder.flowplanAsyncDb = undefined;
  await current?.close();
}

// The Postgres pool of this process, for the system view and the heartbeat
// (null on SQLite or before the first use).
export function poolStats(): { size: number; total: number; idle: number; waiting: number } | null {
  const current: (Db & { pool?: { totalCount: number; idleCount: number; waitingCount: number } }) | undefined = holder.flowplanAsyncDb;
  const pool = current?.pool;
  if (!pool) return null;
  return { size: poolSize(), total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
}
