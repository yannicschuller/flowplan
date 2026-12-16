// Transaction scope shared by the asynchronous drivers and the synchronous
// helpers of modules/platform/db.ts. On globalThis because bundles may hold these
// modules more than once (as modules/platform/db.ts does for its own state).
import { AsyncLocalStorage } from "node:async_hooks";
import { isMainThread, workerData } from "node:worker_threads";

import type { PoolClient } from "pg";
import { z } from "zod";

export type TxOptions = {
  // Serialises transactions with the same key. SQLite needs nothing (BEGIN
  // IMMEDIATE already serialises every writer); Postgres takes a
  // transaction-scoped advisory lock, since READ COMMITTED alone would let
  // two "is this the first account?" checks both pass.
  lock?: string;
  // Who changes the data (modules/shared/types.ts Identity): passed to the relation
  // sync that runs before the commit (modules/platform/db.ts transaction()).
  actor?: unknown;
};

type AfterTransaction = () => void;
type Transaction = {
  // The outermost transaction this scope belongs to.
  root: TxScope;
  depth: number;
  savepoints: number;
  // Set when the transaction has committed or rolled back. Callbacks queued
  // inside it (timers, microtasks) keep its scope, so they check this.
  ended?: boolean;
  // afterTransaction() callbacks, run once it has ended.
  after?: AfterTransaction[];
  // onTransactionRollback() callbacks (modules/platform/db.ts), run when it rolls back.
  rollback?: (() => void)[];
};
type PostgresTransaction = Transaction & {
  backend: "postgres";
  client: PoolClient;
  root: PostgresTransaction;
  queryTimeout?: number;
  broken?: boolean;
  wrote?: boolean;
};
export type TxScope = (Transaction & { backend: "sqlite" }) | PostgresTransaction;
// What is added to every transaction of both drivers (registered by the
// modules that provide it, so the drivers need not import the features): the
// relation sync before the commit (modules/database-model/relation-sync.ts
// registers itself where it loads; the opening asserts it), the records'
// activity drained into row_activity after it (#1091,
// modules/databases/row-activity.ts registers itself where it loads; without it
// the queue waits for the next read or the retention job), the upload
// cleanup after it and what the first use of the database does (PostgreSQL: a
// staged restore, the object storage queue; both: the data steps of
// modules/api/data-steps.ts) – the last two registered by
// modules/platform/db.ts.
export type DbHooks = {
  beforeCommit?: (actor: TxOptions["actor"]) => Promise<void>;
  // Never throws: the activity is never a reason to fail the commit.
  drainActivity?: () => Promise<void>;
  afterCommit?: () => Promise<void>;
  afterRollback?: () => void;
  open?: (backend: "sqlite" | "postgres") => Promise<void>;
};
type State = {
  als: AsyncLocalStorage<TxScope>;
  // SQLite has one connection: the asynchronous transaction holding it, and
  // a promise that settles when it ends (others wait for it).
  sqliteActive: TxScope | null;
  sqliteDone: Promise<void> | null;
  hooks: DbHooks;
};
const holder: typeof globalThis & { flowplanDbContext?: State } = globalThis;
export const dbContext: State = (holder.flowplanDbContext ??= {
  als: new AsyncLocalStorage<TxScope>(),
  sqliteActive: null,
  sqliteDone: null,
  hooks: {},
});
dbContext.hooks ??= {};
// A worker thread of modules/platform/worker-pool.ts (#383): it only reads, on a
// connection of its own – SQLite read-only (a WAL reader beside the main
// thread's connection), PostgreSQL with read-only transactions – and runs
// none of the opening steps, migrations or maintenance; writes stay on the
// main thread.
export const readerThread = () => {
  const data: { flowplanDbReader?: unknown } | null = workerData;
  return !isMainThread && data?.flowplanDbReader === true;
};
// The transaction the caller runs in, if it is still open.
export const currentTx = () => {
  const scope = dbContext.als.getStore();
  return scope && !scope.root.ended ? scope : undefined;
};

// Runs `fn` once the caller's transaction has ended (committed or rolled
// back), outside of it; without a transaction right away. For writes that
// must stay when the transaction is rolled back (security events, refusal
// counters): before the asynchronous database they relied on "transactions
// never span an await" and a microtask; inside an asynchronous transaction
// a microtask would still run inside it.
export function afterTransaction(fn: AfterTransaction) {
  const scope = currentTx();
  if (scope) (scope.root.after ??= []).push(fn);
  // Another flow's asynchronous transaction holds the one SQLite
  // connection (this callback interleaved between its awaits): after it.
  else if (dbContext.sqliteActive && dbContext.sqliteDone) dbContext.sqliteDone.then(() => afterTransaction(fn), reportCallbackFailure);
  else if (dbContext.als.getStore()) dbContext.als.exit(() => settle(fn));
  else settle(fn);
}
// Runs a callback whose failure must not disturb the caller (a rejected
// promise of an asynchronous one is logged, not left unhandled).
const callback = z.function();
function reportCallbackFailure(cause: unknown) {
  console.error("After-transaction callback failed", cause);
}
function settle(fn: AfterTransaction) {
  try {
    const result: unknown = fn();
    if (!result) return;
    const pending: { catch?: unknown } = Object(result);
    if (hasRejectionHandler(pending)) pending.catch(reportCallbackFailure);
  } catch (error) {
    reportCallbackFailure(error);
  }
}
function hasRejectionHandler(result: { catch?: unknown }): result is Pick<Promise<void>, "catch"> {
  return callback.safeParse(result.catch).success;
}
// Called by the drivers when a transaction has ended.
export function endScope(root: TxScope) {
  root.ended = true;
  for (const fn of root.after ?? []) dbContext.als.exit(() => settle(fn));
  root.after = undefined;
}

// The upload cleanup after a commit, outside the transaction; it never
// fails the transaction that has committed.
export async function afterCommit() {
  try {
    await dbContext.als.exit(async () => dbContext.hooks.afterCommit?.());
  } catch (error) {
    console.error("Upload cleanup failed", error);
  }
}

// DATABASE_URL=postgres://… (or postgresql://) selects PostgreSQL; anything
// else (absent, or a file) keeps SQLite.
export function postgresUrl(): string | null {
  const url = process.env.DATABASE_URL?.trim();
  return url && /^postgres(ql)?:\/\//i.test(url) ? url : null;
}
// The connection for what needs a session of its own: LISTEN, the leader's
// session-level advisory lock (modules/platform/cluster/pg-session.ts) and pg_dump,
// pg_restore, psql (modules/platform/pg-backup.ts). Behind PgBouncer in transaction mode
// DATABASE_URL points at the pooler; DATABASE_SESSION_URL then names the
// server itself or a session-mode pool. Without it: DATABASE_URL.
export function postgresSessionUrl(env: Record<string, string | undefined> = process.env): string | null {
  const main = env.DATABASE_URL?.trim();
  if (!main || !/^postgres(ql)?:\/\//i.test(main)) return null;
  const session = env.DATABASE_SESSION_URL?.trim();
  if (!session) return main;
  if (!/^postgres(ql)?:\/\//i.test(session)) throw new Error("DATABASE_SESSION_URL must point to PostgreSQL (postgres://…).");
  return session;
}
// The schema (namespace) inside the Postgres database; tests use one per
// process so parallel test files do not see each other.
export function postgresSchema(): string {
  const schema = process.env.FLOWPLAN_PG_SCHEMA?.trim() || "public";
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error(`FLOWPLAN_PG_SCHEMA is not a plain identifier: ${schema}`);
  return schema;
}
