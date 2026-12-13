// The last run of a background worker and its last error (kept until a
// later run succeeds, with the time it happened). Moved out of
// modules/platform/ops-events.ts, whose counters have no business in the
// error details: ops-events no longer loads error-details, and this file's
// callers (the workers themselves) import both only here.
import { sql } from "drizzle-orm";
import { orm } from "./orm";
import { opsWorkersTable } from "./db-schema/ops-workers";
import { captureWorkerError } from "./error-details";
import { errorText } from "./error-message";

const state: typeof globalThis & { flowplanOpsWorkers?: Map<string, number> } = globalThis;

export async function noteWorkerRun(name: string, cause?: unknown, at = Date.now()) {
  // Frequent workers (every few seconds) write a success once a minute.
  const written = (state.flowplanOpsWorkers ??= new Map());
  if (cause === undefined && at - (written.get(name) ?? -Infinity) < 60_000) return;
  written.set(name, cause === undefined ? at : -Infinity);
  // A failure also goes to the error details of the monitoring (modules/platform/error-details.ts).
  if (cause !== undefined) captureWorkerError(name, cause);
  try {
    if (cause === undefined)
      await orm
        .insert(opsWorkersTable)
        .values({ name, last_run: at })
        .onConflictDoUpdate({ target: opsWorkersTable.name, set: { last_run: sql`excluded.last_run`, last_error: null, error_at: null } });
    else
      await orm
        .insert(opsWorkersTable)
        .values({ name, last_run: at, last_error: errorText(cause).slice(0, 300), error_at: at })
        .onConflictDoUpdate({
          target: opsWorkersTable.name,
          set: { last_run: sql`excluded.last_run`, last_error: sql`excluded.last_error`, error_at: sql`excluded.error_at` },
        });
  } catch {
    // The status is informative only.
  }
}
