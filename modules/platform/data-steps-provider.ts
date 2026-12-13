import type { DatabaseSync } from "node:sqlite";

// The data steps of the migrations (modules/api/data-steps.ts) read features,
// so platform does not import them: that file registers them here when it
// loads, and the database's opening (modules/platform/db.ts), the cluster's
// restore (cluster/duties.ts) and readiness (cluster/health.ts) take them from
// here. Every entry point loads it before the database is opened
// (docs/architecture/modules.md, "Data steps"); one that does not gets this
// error from every query on that database handle, also after a late
// registration (closeDatabase() and reopenDatabase() drop the handle; a new
// one with an opening of its own follows: on SQLite inside reopenDatabase(),
// whose upload cleanup queries the file it opens at once, on PostgreSQL and
// after closeDatabase() with the next query). On globalThis
// because bundles may hold this module more than once.
export type DataStepsProvider = {
  runDataSteps: (only?: string[]) => Promise<void>;
  failedDataSteps: () => Map<string, string>;
};

// The opening steps are installed together. No second, optional registration:
// a database without its bootstrap dependencies must fail before any query.
type OpeningSteps = DataStepsProvider & {
  setupStorage(connection?: DatabaseSync): Promise<void>;
  restorePendingIntoPostgres(): Promise<string | null>;
  ensureStorageTriggers(): Promise<void>;
  ensureSearchStore(): Promise<boolean>;
  ensureVectorStore(): Promise<boolean>;
};

const holder: typeof globalThis & { flowplanDataSteps?: OpeningSteps } = globalThis;

export function installOpeningSteps(provider: OpeningSteps): void {
  holder.flowplanDataSteps = provider;
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class). The database's
// opening (modules/platform/db-driver/index.ts) passes it to the query instead
// of absorbing it, and keeps failing on that database handle.
export const DATA_STEPS_NOT_REGISTERED = "DATA_STEPS_NOT_REGISTERED";
export class DataStepsNotRegisteredError extends Error {
  readonly code = DATA_STEPS_NOT_REGISTERED;
  constructor() {
    super('Data steps are not registered: import "@/modules/api/data-steps" before the database is opened (it registers them; docs/architecture/modules.md, "Data steps").');
    this.name = "DataStepsNotRegisteredError";
  }
}
export const isDataStepsNotRegistered = (cause: unknown): boolean => {
  const error: { code?: unknown } | undefined = cause == null ? undefined : Object(cause);
  return error?.code === DATA_STEPS_NOT_REGISTERED;
};

export function registeredDataSteps(): OpeningSteps {
  const provider = holder.flowplanDataSteps;
  if (!provider) throw new DataStepsNotRegisteredError();
  return provider;
}
