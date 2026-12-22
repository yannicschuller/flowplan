// What stays the same for every record of one batch (rows.import updating
// thousands of records): the database's settings and views, whether its
// workspace has workflows that listen, whether it syncs with an issue
// tracker, a directory or a device's calendar. The rules of a changed record
// (modules/workflows/automations.ts rowChanged) ask for them each time, and
// modules/platform/read-memo.ts forgets with every write – so with PostgreSQL a batch
// spent most of its time asking the same questions again.
//
// Only for a loop that holds the database's properties for its whole run
// anyway, inside one transaction. Outside a batch nothing is remembered.
import { AsyncLocalStorage } from "node:async_hooks";

// On globalThis: bundles may hold this module more than once.
declare global {
  var flowplanBatchFacts: AsyncLocalStorage<Map<string, unknown>> | undefined;
}
const store = (globalThis.flowplanBatchFacts ??= new AsyncLocalStorage<Map<string, unknown>>());

export async function withBatchFacts<T>(fn: () => Promise<T>): Promise<T> {
  return store.getStore() ? await fn() : await store.run(new Map(), fn);
}

export const inBatch = () => !!store.getStore();

// The fact named by key (the lookup and its inputs), asked once per batch.
// Callers must not change what they get.
export function batchFact<T>(key: string, compute: () => Promise<T>): Promise<T>;
export async function batchFact<T>(key: string, compute: () => Promise<T>) {
  const facts = store.getStore();
  if (!facts) return await compute();
  if (facts.has(key)) return facts.get(key);
  const value = await compute();
  facts.set(key, value);
  return value;
}
