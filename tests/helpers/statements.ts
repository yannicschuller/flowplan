// The SQL statements that run while `fn` works, on SQLite and on
// PostgreSQL – to test what is read, not how long it takes.
import { database } from "../../lib/db-driver";
import type { Param } from "../../lib/db-driver/types";
export async function statementsOf<T>(fn: () => Promise<T>): Promise<{ result: T; statements: string[] }> {
  const db = database();
  const { all, one, run } = db;
  const statements: string[] = [];
  const noted = (call: (sql: string, ...params: Param[]) => unknown) =>
    ((sql: string, ...params: Param[]) => {
      statements.push(sql);
      return call.call(db, sql, ...params);
    }) as never;
  Object.assign(db, { all: noted(all), one: noted(one), run: noted(run) });
  try {
    return { result: await fn(), statements };
  } finally {
    Object.assign(db, { all, one, run });
  }
}
