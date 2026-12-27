// The database of this instance, asynchronous (docs/architecture/database.md):
//
//   import { db } from "./db-driver";
//   const user = await db.one<User>("SELECT * FROM users WHERE id=?", id);
//   await db.tx(async () => { await db.run(…); await helper(); });
//
// SQLite unless DATABASE_URL=postgres://… is set. The synchronous helpers of
// modules/platform/db.ts keep working next to it during the transition.
import { database } from "../db";
import { closeDatabase, waitForProbe } from "./connection";
export { database, closeDatabase };
export { databaseEpoch, openingState, poolSize, poolStats, type OpeningState } from "./connection";
import type { Db, Param, Row } from "./types";

export type { Db, Param, Row, RunResult, TxOptions, Backend } from "./types";
export type { Dialect } from "./dialect";
export { foreignKeyViolation, uniqueViolation } from "./dialect";
export { rolledBackConflict, transientFailure } from "./postgres";

// Starts the opening steps if nothing did yet (the readiness probe of a new
// instance) and returns their promise.
export function startOpening(): Promise<void> {
  return waitForProbe(database().one("SELECT 1"));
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
  values: (sql, ...params) => database().values(sql, ...params),
  run: (sql, ...params) => database().run(sql, ...params),
  exec: (sql) => database().exec(sql),
  tx: (fn, options) => database().tx(fn, options),
  inTransaction: () => database().inTransaction(),
  columns: (table) => database().columns(table),
  close: () => closeDatabase(),
};
