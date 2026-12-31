// The statements the application sends to the database while fn runs, on
// both backends: tests count them instead of measuring time.
import { database } from "../../lib/db-driver";

export async function statementsOf<T>(fn: () => Promise<T>): Promise<{ value: T; statements: string[] }> {
  const db = database();
  const { one, all, run } = db;
  const statements: string[] = [];
  Object.assign(db, {
    one: ((sql, ...params) => (statements.push(sql), one(sql, ...params))) as typeof db.one,
    all: ((sql, ...params) => (statements.push(sql), all(sql, ...params))) as typeof db.all,
    run: ((sql, ...params) => (statements.push(sql), run(sql, ...params))) as typeof db.run,
  });
  try {
    return { value: await fn(), statements };
  } finally {
    Object.assign(db, { one, all, run });
  }
}
