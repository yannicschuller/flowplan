// Where a change of records comes from, for their activity (#1091,
// modules/databases/row-activity.ts): the triggers of schema 201 note every write of a
// record's cells with the person in rows.updated_by; what is not a person
// typing – an import, a duplicate, a restore, an automation – runs inside
// withRowActivity(), and modules/platform/db.ts run() stamps the notes its record writes
// made with it. No imports: modules/platform/db.ts loads this.
import { AsyncLocalStorage } from "node:async_hooks";

export type ActivityVia =
  // A workflow (its page, named at drain time) or a database rule (its name).
  | { k: "automation"; workflow?: string; name?: string }
  | { k: "import" }
  | { k: "duplicate"; from: string }
  // Back from the trash: who deleted it, and when (ms).
  | { k: "restore"; by: string | null; at: number }
  // A version of the database restored.
  | { k: "version" }
  // "Vorhandene Nummern übernehmen" (#1087): one entry, not one per value.
  | { k: "tickets" };
type Scope = { via: ActivityVia; by?: string | null };

const host: typeof globalThis & { flowplanRowActivity?: AsyncLocalStorage<Scope>; flowplanWorkflowRun?: AsyncLocalStorage<Run> } = globalThis;
const store = (host.flowplanRowActivity ??= new AsyncLocalStorage<Scope>());
// `by`: the account the change counts for (an automation acts as its owner);
// undefined keeps the one the record write names.
export const withRowActivity = <T>(via: ActivityVia, fn: () => T, by?: string | null): T => store.run({ via, by }, fn);

// The workflow run a write happens in (modules/workflows/context.ts keeps it
// on globalThis): its record writes count as the automation's.
type Run = { pageId: string; mode: string };
export function activityScope(): Scope | undefined {
  const own = store.getStore();
  if (own) return own;
  const run = host.flowplanWorkflowRun?.getStore();
  return run ? { via: { k: "automation", workflow: run.pageId } } : undefined;
}
// Statements that write records (and so fire the triggers).
// Drizzle quotes the name (modules/platform/orm.ts).
export const RECORD_WRITE = /^\s*(?:UPDATE|INSERT\s+INTO)\s+"?rows\b/i;
