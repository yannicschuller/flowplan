// Runs `hook` with the SQL before each statement of the query builder
// (modules/platform/orm.ts) until the returned function is called: a test
// changes data between two statements of one lookup, as another request or
// process would.
import type { Query } from "drizzle-orm";
import { PgPreparedQuery } from "drizzle-orm/pg-core";
import type { RemoteCallback } from "drizzle-orm/pg-proxy";
import { z } from "zod";

type CachedQuery = (sql: string, params: Query["params"], execute: () => ReturnType<RemoteCallback>) => ReturnType<RemoteCallback>;
function hasQueryCache(query: typeof PgPreparedQuery.prototype): query is typeof PgPreparedQuery.prototype & { queryWithCache: CachedQuery } {
  return "queryWithCache" in query && z.function().safeParse(query.queryWithCache).success;
}

export function beforeStatements(hook: (sql: string) => Promise<void> | void) {
  const prepared = PgPreparedQuery.prototype;
  if (!hasQueryCache(prepared)) throw new Error("Drizzle's queryWithCache is gone");
  const original = prepared.queryWithCache;
  prepared.queryWithCache = async function (...args) {
    await hook(args[0]);
    return await original.apply(this, args);
  };
  return () => {
    prepared.queryWithCache = original;
  };
}
