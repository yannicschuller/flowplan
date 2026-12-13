// Counters of the workflow engine for the administration's monitoring
// (docs/specs/workflows.md §9.10, §12): what this instance did since it
// started, and the state of the queue from the database (all instances).
import { and, count, eq, gt, inArray, isNull, lte, min, sql, type SQL } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workflowAiUsageTable } from "./db-schema/workflow-ai-usage";
import { workflowEventsTable } from "./db-schema/workflow-events";
import { workflowStepsTable } from "./db-schema/workflow-steps";

type Counter = "started" | "succeeded" | "failed" | "throttled" | "cascade" | "claimed" | "leaseLost" | "swept" | "dispatched" | "events";
const holder: typeof globalThis & { flowplanWorkflowCounters?: Record<Counter, number> & { since: number } } = globalThis;
const counters = () =>
  (holder.flowplanWorkflowCounters ??= { since: Date.now(), started: 0, succeeded: 0, failed: 0, throttled: 0, cascade: 0, claimed: 0, leaseLost: 0, swept: 0, dispatched: 0, events: 0 });
export function noteWorkflow(counter: Counter, n = 1) {
  counters()[counter] += n;
}
export const workflowCounters = () => ({ ...counters() });

export async function workflowMonitoring(now = Date.now()) {
  type Counted = typeof workflowRunsTable | typeof workflowsTable | typeof workflowStepsTable | typeof workflowEventsTable;
  // COUNT(*) as a number on both databases (pg-types reads bigint as a number).
  const n = async (table: Counted, where: SQL | undefined) => Number((await orm.select({ n: count() }).from(table).where(where))[0]?.n || 0);
  const runs = workflowRunsTable;
  const steps = workflowStepsTable;
  const [oldest] = await orm
    .select({ due: min(steps.due_at) })
    .from(steps)
    .where(and(eq(steps.status, "queued"), lte(steps.due_at, now)));
  const lastHour = now - 3_600_000;
  const finished = await n(runs, and(gt(runs.finished_at, lastHour), inArray(runs.status, ["succeeded", "failed"])));
  const failed = await n(runs, and(gt(runs.finished_at, lastHour), eq(runs.status, "failed")));
  const usage = workflowAiUsageTable;
  const [tokens] = await orm
    .select({ n: sql<number>`coalesce(sum(${usage.tokens}),0)` })
    .from(usage)
    .where(eq(usage.day, new Date(now).toISOString().slice(0, 10)));
  return {
    activeWorkflows: await n(workflowsTable, eq(workflowsTable.status, "active")),
    runsPerMinute: await n(runs, gt(runs.created_at, now - 60_000)),
    queuedSteps: await n(steps, eq(steps.status, "queued")),
    runningSteps: await n(steps, eq(steps.status, "running")),
    waitingSteps: await n(steps, eq(steps.status, "waiting")),
    oldestDueMs: oldest?.due ? now - Number(oldest.due) : 0,
    undispatchedEvents: await n(workflowEventsTable, isNull(workflowEventsTable.dispatched_at)),
    failureRate: finished ? failed / finished : 0,
    aiTokensToday: Number(tokens?.n || 0),
    instance: workflowCounters(),
  };
}
