// Imports write in short transactions (0.12.3). One transaction for a whole
// import held SQLite's write lock for up to a minute: other requests of the
// same process waited for it, those of the other processes
// (FLOWPLAN_PROCESSES) failed after the busy timeout with "database is
// locked". Now the writers (modules/import-export/importers/write.ts, modules/import-export/zip-import.ts)
// hand their work to an ImportRun: `each` groups items into transactions
// of about BATCH_MS, `step` runs one piece of work in a transaction of its
// own. Between transactions the run gives way: on SQLite, once it held the
// lock for BATCH_MS, it pauses as long (at most BATCH_MS), so a writer of
// another process polling with SQLite's busy handler (every 100 ms at
// most) finds the lock free; on PostgreSQL (row locks, no global write
// lock) one turn of the event loop is enough.
//
// Consistency: an import either completes or leaves nothing behind. Every
// page and template a run creates is recorded in the same transaction that
// creates it (instance_state rows "import-run:<id>:<n>", next to a header
// "import-run:<id>" with a heartbeat). The last transaction of a
// successful import removes the record; a failed one deletes what it made
// (abort: the pages with their files, records and documents, as deleting
// them from the trash does). A run whose process ended meanwhile (no
// heartbeat for STALE_MS) is cleaned up the same way by the leader's sweep
// (sweepAbandonedImports, modules/admin/admin-ops.ts). While an import runs, its pages
// are visible as they are made.
//
// Inside a transaction of the caller (a test, or a caller that wants it
// atomic) the run writes into that transaction: no batches, no record.
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { eq, inArray, like, or } from "drizzle-orm";
import { all, refreshPlannerStatistics, transaction } from "@/modules/platform/db";
import { errorMessage } from "@/modules/platform/error-message";
import { orm } from "@/modules/platform/orm";
import { instanceStateTable } from "@/modules/platform/db-schema/instance-state";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { database } from "@/modules/platform/db-driver";
import { currentTx, dbContext } from "@/modules/platform/db-driver/context";
import type { Identity, Page } from "@/modules/shared/types";

export const BATCH_MS = 100;
const HEARTBEAT_MS = 30_000;
export const IMPORT_RUN_STALE_MS = 10 * 60_000;
const PURGE_PAGES = 100;
const PREFIX = "import-run:";

const state = instanceStateTable;
// A run's record: its header and its batches (`<key>:<n>`).
const deleteRecord = (key: string) => orm.delete(state).where(or(eq(state.key, key), like(state.key, `${key}:%`)));

type Header = { workspaceId: string; userId: string; at: number };
type Created = { pages?: string[]; templates?: string[] };

const pause = (ms: number) => new Promise<void>((resolve) => (ms > 0 ? setTimeout(resolve, ms) : setImmediate(resolve)));

export type ImportRun = ReturnType<typeof importRun>;

export function importRun(user: Identity, workspaceId: string) {
  const runId = randomUUID();
  const key = `${PREFIX}${runId}`;
  // Inside the caller's transaction: everything goes with it.
  const outer = !!currentTx();
  const sqlite = database().backend === "sqlite";
  let batch = 0;
  let started = false;
  let held = 0;
  // Created in the current transaction, recorded before it commits.
  let pages: string[] = [];
  let templates: string[] = [];
  // Created in committed transactions (for abort).
  const committed: Created = { pages: [], templates: [] };
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const record = async () => {
    if (outer) return;
    if (!started) {
      started = true;
      const header: Header = { workspaceId, userId: user.id, at: Date.now() };
      await orm.insert(state).values({ key, value: JSON.stringify(header) });
      // Outside the transaction's async context.
      heartbeat = dbContext.als.exit(() =>
        setInterval(
          () => {
            orm
              .update(state)
              .set({ value: JSON.stringify({ ...header, at: Date.now() }) })
              .where(eq(state.key, key))
              .catch(() => console.error("Import heartbeat failed", runId));
          },
          HEARTBEAT_MS,
        ),
      );
      heartbeat.unref?.();
    }
    if (!pages.length && !templates.length) return;
    const created: Created = { ...(!!pages.length && { pages }), ...(!!templates.length && { templates }) };
    await orm.insert(state).values({ key: `${key}:${++batch}`, value: JSON.stringify(created) });
  };
  // One transaction: `work`, then the record of what it created.
  const inTransaction = async <T>(work: () => Promise<T>): Promise<T> => {
    // Inside the caller's transaction, or one of this run (a step called
    // from a step): part of it.
    if (outer || currentTx()) return await work();
    const start = performance.now();
    pages = [];
    templates = [];
    try {
      const value = await transaction(async () => {
        const value = await work();
        await record();
        return value;
      }, user);
      committed.pages!.push(...pages);
      committed.templates!.push(...templates);
      return value;
    } finally {
      pages = [];
      templates = [];
      held += performance.now() - start;
      await giveWay();
    }
  };
  // After a transaction: one turn of the event loop; on SQLite, once the
  // lock was held for BATCH_MS, a pause as long.
  const giveWay = async () => {
    if (sqlite && held >= BATCH_MS) {
      await pause(Math.min(held, BATCH_MS));
      held = 0;
    } else await pause(0);
  };

  return {
    id: runId,
    // A page (journal day, journal, database …) this run created.
    page(pageId: string) {
      if (!outer) pages.push(pageId);
    },
    template(templateId: string) {
      if (!outer) templates.push(templateId);
    },
    // `work` in a transaction of its own.
    step<T>(work: () => Promise<T>): Promise<T> {
      return inTransaction(work);
    },
    // `fn` for every item, in transactions of about BATCH_MS each; `done`
    // runs after each commit with the number of items written so far (the
    // job's progress: written apart from a transaction, it shows).
    async each<T, WriteResult extends Promise<unknown> = Promise<unknown>, Progress = unknown>(
      items: readonly T[],
      fn: (item: T, index: number) => WriteResult,
      done?: (count: number) => Progress,
    ) {
      let i = 0;
      while (i < items.length) {
        const start = performance.now();
        await inTransaction(async () => {
          do {
            await fn(items[i], i);
            i++;
          } while (i < items.length && performance.now() - start < BATCH_MS);
        });
        await Promise.resolve(done?.(i));
      }
    },
    // The same with work that needs no database (converting a document,
    // its editor state) done outside: `prepare` for items for about
    // BATCH_MS, then `write` for them in one transaction.
    async prepared<T, P, WriteResult extends Promise<unknown> = Promise<unknown>, Progress = unknown>(
      items: readonly T[],
      prepare: (item: T, index: number) => P | Promise<P>,
      write: (prepared: P, item: T, index: number) => WriteResult,
      done?: (count: number) => Progress,
    ) {
      let i = 0;
      while (i < items.length) {
        const start = performance.now();
        const batch: [P, T, number][] = [];
        do {
          batch.push([await prepare(items[i], i), items[i], i]);
          i++;
        } while (i < items.length && performance.now() - start < BATCH_MS);
        await inTransaction(async () => {
          for (const [value, item, index] of batch) await write(value, item, index);
        });
        await Promise.resolve(done?.(i));
      }
    },
    // The last transaction of a successful import: `work`, and the record
    // goes.
    async finish<T>(work: () => Promise<T>): Promise<T> {
      const value = await inTransaction(async () => {
        const value = await work();
        if (!outer) await deleteRecord(key);
        return value;
      });
      stop();
      // The planner's statistics are from before the import, when the tables
      // could be empty.
      if (!outer && !currentTx()) await refreshPlannerStatistics();
      return value;
    },
    // A failed import: what it made goes again. A failure here leaves the
    // record for the sweep.
    async abort() {
      stop();
      if (outer || !started) return;
      try {
        await purgeCreated(workspaceId, committed, user);
        await deleteRecord(key);
      } catch (error) {
        console.error("Import cleanup failed; the sweep retries", errorMessage(error) || error);
      }
    },
  };
  function stop() {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
  }
}

// Deletes pages and templates an import made, in short transactions.
async function purgeCreated(workspaceId: string, created: Created, actor?: Identity) {
  const { purgePages } = await import("@/modules/workspaces/workspace-lifecycle");
  const ids = [...new Set(created.pages || [])];
  for (let i = 0; i < ids.length; i += PURGE_PAGES) {
    const chunk = ids.slice(i, i + PURGE_PAGES);
    await transaction(async () => {
      // Raw: whole rows as Pages for purgePages() (workspaces).
      const pages = await all<Page>(`SELECT * FROM pages WHERE id IN (${chunk.map(() => "?").join(",")})`, ...chunk);
      if (pages.length) await purgePages(workspaceId, pages);
    }, actor);
    await pause(BATCH_MS / 2);
  }
  const templates = [...new Set(created.templates || [])];
  for (let i = 0; i < templates.length; i += PURGE_PAGES) {
    const chunk = templates.slice(i, i + PURGE_PAGES);
    await orm.delete(templatesTable).where(inArray(templatesTable.id, chunk));
  }
}

// Runs of imports whose process ended (no heartbeat for STALE_MS): what
// they made is deleted (the leader's sweep, modules/admin/admin-ops.ts).
export async function sweepAbandonedImports(now = Date.now()) {
  const rows = await orm.select({ key: state.key, value: state.value }).from(state).where(like(state.key, `${PREFIX}%`));
  let swept = 0;
  for (const row of rows) {
    const runId = row.key.slice(PREFIX.length);
    if (runId.includes(":")) continue;
    let header: Header;
    try {
      header = z.object({ workspaceId: z.string(), userId: z.string(), at: z.number() }).parse(JSON.parse(row.value));
    } catch {
      header = { workspaceId: "", userId: "", at: 0 };
    }
    if (now - Number(header.at || 0) < IMPORT_RUN_STALE_MS) continue;
    const created: Created = { pages: [], templates: [] };
    for (const part of rows.filter((r) => r.key.startsWith(`${row.key}:`)))
      try {
        const value = z.object({ pages: z.array(z.string()).optional(), templates: z.array(z.string()).optional() }).parse(JSON.parse(part.value));
        created.pages!.push(...(value.pages || []));
        created.templates!.push(...(value.templates || []));
      } catch {}
    // The workspace of the pages themselves (a header that cannot be read).
    const workspaceId =
      header.workspaceId ||
      (created.pages!.length
        ? (await orm.select({ workspace_id: pagesTable.workspace_id }).from(pagesTable).where(eq(pagesTable.id, created.pages![0])).limit(1))[0]?.workspace_id
        : undefined);
    if (workspaceId) await purgeCreated(workspaceId, created);
    await deleteRecord(row.key);
    swept++;
  }
  return swept;
}
