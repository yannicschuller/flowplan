// Workflow events (docs/specs/workflows.md §8.2): the outbox written in
// the transaction of the write that caused them (the dispatcher that turns
// them into runs is ./dispatch.ts). Cheap when nobody listens: before anything else one
// indexed lookup in workflow_triggers (which only holds the triggers of
// active versions), remembered for the request (modules/platform/read-memo.ts).
import { z } from "zod";
import { and, eq, inArray, isNull, sql as q } from "drizzle-orm";
import { batchFact } from "@/modules/platform/batch-facts";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { workflowTriggersTable } from "@/modules/platform/db-schema/workflow-triggers";
import { workflowEventsTable } from "./db-schema/workflow-events";
import { memoized } from "@/modules/platform/read-memo";
import { currentRun } from "./context";
import { noteWorkflow } from "./monitoring";
import { wakeAfterCommit } from "./wake";
import { moduleOff } from "@/modules/feature-modules/instance-modules";

const holder: typeof globalThis & { flowplanWorkflowLookups?: number } = globalThis;
// How many trigger lookups ran (the "≤ 1 index lookup per event" measurement).
export const triggerLookups = () => holder.flowplanWorkflowLookups ?? 0;

// Which of `kinds` have triggers for this scope (or the whole workspace):
// kind → inline ("immediate part") / queued.
export async function workflowListeners(workspaceId: string, kinds: string[], scopeId = ""): Promise<{ inline: Set<string>; queued: Set<string> }> {
  const key = `wf-listen:${workspaceId}:${kinds.join(",")}:${scopeId}`;
  const lookup = async () => {
    holder.flowplanWorkflowLookups = (holder.flowplanWorkflowLookups ?? 0) + 1;
    const t = workflowTriggersTable;
    const rows = await orm
      .selectDistinct({ kind: t.kind, inline: t.inline })
      .from(t)
      .where(and(eq(t.workspace_id, workspaceId), inArray(t.kind, kinds), inArray(t.scope_id, [scopeId, ""])));
    const out = { inline: new Set<string>(), queued: new Set<string>() };
    for (const r of rows) (Number(r.inline) ? out.inline : out.queued).add(r.kind);
    return out;
  };
  return await batchFact(key, () => memoized(key, lookup));
}
export async function listening(workspaceId: string, kinds: string[], scopeId = "", inline = false) {
  const l = await workflowListeners(workspaceId, kinds, scopeId);
  return kinds.some((k) => (inline ? l.inline : l.queued).has(k));
}

const eventPayload = z.record(z.string(), z.unknown());

export type EmitInput = {
  workspaceId: string;
  scopeId?: string;
  pageId?: string | null;
  rowId?: string | null;
  payload?: z.infer<typeof eventPayload>;
  actorId?: string | null;
  // Once only per key (a message id, a schedule slot …).
  dedupeKey?: string;
  // Earliest dispatch (debounce).
  dueAt?: number;
  // page.changed: a later change moves the pending event (dedupeKey required).
  debounce?: boolean;
  // The caller looked up the listeners already.
  checked?: boolean;
};
// Writes an event into the outbox (inside the caller's transaction) when a
// workflow listens. The run that caused it, if any, and its depth go with it.
export async function emitWorkflowEvent(kind: string, input: EmitInput): Promise<string | null> {
  if (!input.checked && !(await listening(input.workspaceId, [kind], input.scopeId ?? ""))) return null;
  // Workflows switched off for the instance (#386): nothing is recorded, so
  // no backlog of runs starts once they are switched on again.
  if (await moduleOff("workflows")) return null;
  const origin = currentRun();
  const now = Date.now();
  const eventId = id();
  const e = workflowEventsTable;
  const insert = orm.insert(e).values({
    id: eventId,
    workspace_id: input.workspaceId,
    kind,
    scope_id: input.scopeId ?? "",
    page_id: input.pageId ?? null,
    row_id: input.rowId ?? null,
    payload: JSON.stringify(input.payload ?? {}).slice(0, 500_000),
    actor_id: input.actorId ?? null,
    origin_run_id: origin?.runId ?? null,
    depth: origin ? origin.depth + 1 : 0,
    dedupe_key: input.dedupeKey ?? null,
    due_at: input.dueAt ?? now,
    created_at: now,
  });
  if (!input.dedupeKey) await insert;
  else if (input.debounce)
    await insert.onConflictDoUpdate({
      target: e.dedupe_key,
      set: { due_at: q`excluded.due_at`, payload: q`excluded.payload`, actor_id: q`excluded.actor_id` },
      setWhere: isNull(e.dispatched_at),
    });
  else await insert.onConflictDoNothing({ target: e.dedupe_key });
  noteWorkflow("events");
  wakeAfterCommit();
  return eventId;
}
