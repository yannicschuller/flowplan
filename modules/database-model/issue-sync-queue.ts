// Records waiting for a push to GitHub/GitLab (modules/issues/issue-sync.ts). Kept
// apart from the sync engine so that the write paths (modules/workflows/automations.ts,
// comments) can note a change without loading it. Changes the sync makes
// itself run "quietly" and are not queued again.
import { eq, sql } from "drizzle-orm";
import { batchFact } from "@/modules/platform/batch-facts";
import { orm } from "@/modules/platform/orm";
import { issueSyncMapsTable } from "@/modules/platform/db-schema/issue-sync-maps";
import { issueSyncQueueTable } from "./db-schema/issue-sync-queue";
import type { IssueSyncConfig } from "./issue-sync-config";

type QueueState = { quiet: number; onQueued?: (pageId: string) => void };
const runtime: typeof globalThis & { flowplanIssueQueue?: QueueState } = globalThis;
const state = (runtime.flowplanIssueQueue ??= { quiet: 0 });

export async function quietly<T>(fn: () => T): Promise<T> {
  state.quiet++;
  try {
    return await fn();
  } finally {
    state.quiet--;
  }
}

// After a record (or its comments) changed: queue it when its database
// syncs towards GitHub/GitLab. One indexed lookup for all other databases.
export async function queueIssuePush(pageId: string, rowId: string) {
  if (state.quiet) return;
  const map = await batchFact(`issue-sync:${pageId}`, async () => {
    const [found] = await orm
      .select({ config: issueSyncMapsTable.config })
      .from(issueSyncMapsTable)
      .where(eq(issueSyncMapsTable.page_id, pageId))
      .limit(1);
    return found;
  });
  if (!map) return;
  try {
    const config: Partial<Pick<IssueSyncConfig, "direction">> = JSON.parse(map.config);
    if (config.direction === "pull") return;
  } catch (error) {
    console.warn(`Issue sync: the mapping of ${pageId} is unreadable, record ${rowId} not queued: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  await orm
    .insert(issueSyncQueueTable)
    .values({ row_id: rowId, page_id: pageId, at: Date.now() })
    .onConflictDoUpdate({ target: issueSyncQueueTable.row_id, set: { at: sql`excluded.at` } });
  state.onQueued?.(pageId);
}

// The worker (modules/issues/issue-sync.ts) pushes shortly after a change.
export function onIssueQueued(fn: ((pageId: string) => void) | undefined) {
  state.onQueued = fn;
}
