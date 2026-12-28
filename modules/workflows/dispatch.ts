// Turning workflow events into runs (docs/specs/workflows.md §8.2): the
// dispatcher claims the events of the outbox (./events.ts) and starts a run
// for every matching trigger without an immediate part; a record write
// starts the workflows whose trigger has one right away, inside its
// transaction (./inline.ts walks them).
import { and, asc, eq, inArray, isNull, sql as q } from "drizzle-orm";
import { all, inSavepoint, one, sql, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowTriggersTable } from "@/modules/platform/db-schema/workflow-triggers";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workflowEventsTable } from "./db-schema/workflow-events";
import { workflowVersionsTable } from "./db-schema/workflow-versions";
import type { Identity, Page, Row } from "@/modules/shared/types";
import { RECORD_TRIGGERS } from "./catalog";
import { currentRun } from "./context";
import { startInlineRun, startLiveRun, type WorkflowRow } from "./engine";
import { graphOf } from "./graph-store";
import { isWorkflowText } from "./nodes/data";
import { workflowListeners, type EmitInput } from "./events";
import { parseGraph, type WorkflowGraph } from "./graph";
import { recordEventKinds, type RecordEventKind } from "./hooks";
import { noteWorkflow } from "./monitoring";
import { triggerMatches, type WorkflowEvent } from "./nodes/triggers";
import { runnerIdentity } from "./runner";

const EVENT_LEASE_MS = 2 * 60_000;
type Cells = Row["cells"];

// Own changes do not trigger the own workflow (unless asked to).
const ownChange = (originPage: string | null | undefined, workflowPage: string, graph: WorkflowGraph) =>
  originPage === workflowPage && !graph.settings.triggerOnOwnChanges;

type TriggerRow = { page_id: string; node_id: string; version_id: string; kind: string; config: string };

async function claimEvents(now: number, limit = 20) {
  // raw: the claim locks rows inside a subquery of UPDATE … RETURNING, which the builder and SQLite's bridge cannot take.
  return await all<WorkflowEvent & { due_at: number }>(
    `UPDATE workflow_events SET lease_until=? WHERE id IN (SELECT id FROM workflow_events WHERE dispatched_at IS NULL AND due_at<=? AND lease_until<=? ORDER BY due_at LIMIT ${limit}${sql.skipLocked()}) RETURNING id,workspace_id,kind,scope_id,page_id,row_id,payload,actor_id,origin_run_id,depth,due_at`,
    now + EVENT_LEASE_MS,
    now,
    now,
  );
}

// Turns due events into runs, one transaction per event (§8.2): matching
// triggers, visibility for the person each workflow runs as, cascade and
// rate limits. Returns how many events were dispatched.
export async function dispatchEvents(now = Date.now()) {
  const events = await claimEvents(now);
  let dispatched = 0;
  for (const event of events)
    try {
      if (await transaction(async () => await dispatchOne(event))) dispatched++;
    } catch (error) {
      console.error("Workflow event failed", error);
    }
  if (dispatched) noteWorkflow("dispatched", dispatched);
  return dispatched;
}

async function dispatchOne(event: WorkflowEvent) {
  // Taken once: a second dispatcher (another instance) changes nothing.
  const e = workflowEventsTable;
  const mine = await changes(
    orm
      .update(e)
      .set({ dispatched_at: Date.now(), dedupe_key: q`CASE WHEN ${e.kind}='page.changed' THEN NULL ELSE ${e.dedupe_key} END` })
      .where(and(eq(e.id, event.id), isNull(e.dispatched_at))),
  );
  if (!mine) return false;
  const payload: NonNullable<EmitInput["payload"]> = JSON.parse(event.payload || "{}");
  // Schedules, dates and manual starts are aimed at one trigger.
  const tr = workflowTriggersTable;
  const columns = { page_id: tr.page_id, node_id: tr.node_id, version_id: tr.version_id, kind: tr.kind, config: tr.config };
  const triggers: TriggerRow[] =
    isWorkflowText(payload.workflow) && isWorkflowText(payload.node)
      ? await orm
          .select(columns)
          .from(tr)
          .where(and(eq(tr.page_id, payload.workflow), eq(tr.node_id, payload.node), eq(tr.kind, event.kind)))
      : await orm
          .select(columns)
          .from(tr)
          .where(and(eq(tr.workspace_id, event.workspace_id), eq(tr.kind, event.kind), inArray(tr.scope_id, [event.scope_id, ""]), eq(tr.inline, 0)))
          .orderBy(asc(tr.page_id), asc(tr.node_id));
  const r = workflowRunsTable;
  const originPage = event.origin_run_id ? (await orm.select({ page_id: r.page_id }).from(r).where(eq(r.id, event.origin_run_id)).limit(1))[0]?.page_id : null;
  for (const t of triggers) {
    // raw: whole rows of workflows and pages, handed on to the run as WorkflowRow and Page.
    const workflow = await one<WorkflowRow>("SELECT * FROM workflows WHERE page_id=?", t.page_id);
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", t.page_id);
    if (!workflow || !page || page.deleted_at || workflow.status !== "active" || workflow.active_version_id !== t.version_id) continue;
    const graph = await graphOf({ id: "", version_id: t.version_id });
    const node = graph?.nodes.find((n) => n.id === t.node_id);
    if (!graph || !node || node.disabled) continue;
    // Mail goes to the one workflow its address names.
    if (event.kind === "mail.received" && payload.workflow !== t.page_id) continue;
    if (ownChange(originPage, t.page_id, graph)) continue;
    try {
      await inSavepoint(async () => {
        const mentionRunner = node.type === "trigger.mention" && node.config.who === "me";
        if (mentionRunner && payload.userId !== (workflow.runner_id || undefined)) return;
        const config = mentionRunner ? { ...node.config, who: "any" } : node.config;
        // Whose bookings a trigger hears and which properties it watches
        // depend on the person it runs as.
        const runner = await runnerIdentity(workflow.runner_id);
        if (!(await triggerMatches(node.type, config, event, payload, runner))) return;
        await startLiveRun({ workflow, page, graph, node, event, payload });
      });
    } catch (error) {
      console.error(`Workflow ${t.page_id}: event ${event.kind} failed`, error);
    }
  }
  return true;
}

type InlineTrigger = { page_id: string; node_id: string; version_id: string; kind: string; config: string; runner_id: string | null; graph: string; settings: string };

// The workflows of this database whose trigger has an immediate part, for a
// record event (and "done" when it just became done). One indexed lookup
// when there are none.
export async function runInlineWorkflows(input: { page: Page; rowId: string; actor: Identity | null; event: RecordEventKind; before?: Cells | null; after?: Cells; done?: boolean }) {
  const kinds = recordEventKinds(input.event, input.done);
  if (!kinds.length) return 0;
  if (!(await workflowListeners(input.page.workspace_id, kinds, input.page.id)).inline.size) return 0;
  const wt = workflowTriggersTable;
  const wf = workflowsTable;
  const wv = workflowVersionsTable;
  const wp = pagesTable;
  const triggers: InlineTrigger[] = await orm
    .select({ page_id: wt.page_id, node_id: wt.node_id, version_id: wt.version_id, kind: wt.kind, config: wt.config, runner_id: wf.runner_id, graph: wv.graph, settings: wf.settings })
    .from(wt)
    .innerJoin(wf, and(eq(wf.page_id, wt.page_id), eq(wf.status, "active"), eq(wf.active_version_id, wt.version_id)))
    .innerJoin(wv, eq(wv.id, wt.version_id))
    .innerJoin(wp, and(eq(wp.id, wt.page_id), isNull(wp.deleted_at)))
    .where(and(eq(wt.workspace_id, input.page.workspace_id), inArray(wt.kind, kinds), eq(wt.scope_id, input.page.id), eq(wt.inline, 1)))
    .orderBy(asc(wt.page_id), asc(wt.node_id));
  if (!triggers.length) return 0;
  let started = 0;
  const origin = currentRun();
  for (const t of triggers) {
    const graph = parseGraph(JSON.parse(t.graph));
    const node = graph.nodes.find((n) => n.id === t.node_id);
    if (!node || !RECORD_TRIGGERS.has(node.type)) continue;
    if (ownChange(origin?.pageId, t.page_id, graph)) continue;
    const event = {
      id: "",
      workspace_id: input.page.workspace_id,
      kind: t.kind,
      scope_id: input.page.id,
      page_id: input.page.id,
      row_id: input.rowId,
      payload: "",
      actor_id: input.actor?.id ?? null,
      origin_run_id: origin?.runId ?? null,
      depth: origin ? origin.depth + 1 : 0,
    };
    const payload = { before: input.before || {}, after: input.after || {}, changed: Object.keys({ ...input.before, ...input.after }), via: input.event === "form" ? "form" : "app" };
    if (!(await triggerMatches(node.type, node.config, event, payload, await runnerIdentity(t.runner_id)))) continue;
    if (await startInlineRun({ trigger: t, graph, node, event, payload, actor: input.actor, record: input })) started++;
  }
  return started;
}
