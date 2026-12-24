// Creating a run (docs/specs/workflows.md §8): the run row and its trigger
// step, the successors queued in the same transaction, the end of the run
// when nothing is open any more. Cut verbatim out of ./engine.ts so the
// workflow store (./store.ts, test runs) does not import the engine;
// engine.ts re-exports createRun for its other callers.
import { and, count, eq, gt, inArray, sql as q } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { keptOutput } from "@/modules/appointments/follow";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import type { Page } from "@/modules/shared/types";
import { workflowStepsTable } from "./db-schema/workflow-steps";
import type { RunRow, WorkflowRow } from "@/modules/workflows/workflow-rows";
import { outgoing, type WorkflowGraph, type WorkflowNode } from "./graph";
import { rememberGraph } from "./graph-store";
import { noteWorkflow } from "./monitoring";
import { StepError, type NodeRun } from "./nodes/types";
import { OPEN } from "./run-control";

export const OUTPUT_LIMIT = 256 * 1024;
const steps_ = workflowStepsTable;
const runs_ = workflowRunsTable;
const workflows_ = workflowsTable;

// Queues the nodes behind a port (one instance per arrival, §5.1).
export async function enqueueSuccessors(runId: string, graph: WorkflowGraph, nodeId: string, port: string, stepId: string, iteration: string) {
  const now = Date.now();
  let n = 0;
  for (const edge of outgoing(graph, nodeId, port)) {
    await queueStep({ run_id: runId, node_id: edge.to.node, iteration, via: stepId, now });
    n++;
  }
  return n;
}
// A queued step, once per (run, node, iteration, via).
export async function queueStep(s: { run_id: string; node_id: string; iteration: string; via: string; now: number }) {
  await orm
    .insert(steps_)
    .values({ id: id(), run_id: s.run_id, node_id: s.node_id, iteration: s.iteration, via: s.via, status: "queued", due_at: s.now, created_at: s.now })
    .onConflictDoNothing({ target: [steps_.run_id, steps_.node_id, steps_.iteration, steps_.via] });
}
// Ends the run when nothing is open any more (inside the step's transaction;
// the run row is locked first, so two branches ending together see each other).
export async function finishIfDone(runId: string, live: { pageId: string } | null) {
  await orm.update(runs_).set({ steps: q`${runs_.steps}` }).where(eq(runs_.id, runId));
  const [open] = await orm.select({ n: count() }).from(steps_).where(and(eq(steps_.run_id, runId), inArray(steps_.status, OPEN)));
  if (Number(open?.n || 0)) return false;
  const changed = await changes(orm.update(runs_).set({ status: "succeeded", finished_at: Date.now() }).where(and(eq(runs_.id, runId), inArray(runs_.status, OPEN))));
  if (changed && live) await orm.update(workflows_).set({ failure_streak: 0 }).where(and(eq(workflows_.page_id, live.pageId), gt(workflows_.failure_streak, 0)));
  if (changed) noteWorkflow("succeeded");
  return true;
}
export type StartRun = {
  workflow: Pick<WorkflowRow, "page_id" | "workspace_id" | "runner_id"> & { settings?: string };
  page: Page;
  versionId: string;
  graph: WorkflowGraph;
  triggerNode: WorkflowNode;
  triggerValue: unknown;
  mode: RunRow["mode"];
  runnerId: string | null;
  eventId?: string | null;
  depth?: number;
  originRunId?: string | null;
  // Test runs: the draft graph, kept with the trigger step, and their options.
  testGraph?: WorkflowGraph;
  testOptions?: NodeRun["options"];
  // The immediate part queues the successors itself.
  noSuccessors?: boolean;
};
// Creates a run with its trigger step done and the next steps queued.
export async function createRun(s: StartRun): Promise<string> {
  const runId = id();
  const now = Date.now();
  const versionId = s.testGraph ? `test:${runId}` : s.versionId;
  await orm.insert(runs_).values({
    id: runId,
    page_id: s.page.id,
    workspace_id: s.workflow.workspace_id,
    version_id: versionId,
    runner_id: s.runnerId,
    mode: s.mode,
    trigger_node_id: s.triggerNode.id,
    event_id: s.eventId ?? null,
    status: "running",
    depth: s.depth ?? 0,
    origin_run_id: s.originRunId ?? null,
    steps: 1,
    created_at: now,
    started_at: now,
  });
  const stepId = id();
  const output = JSON.stringify(s.triggerValue ?? {});
  if (output.length > OUTPUT_LIMIT) throw new StepError("Ausgabe zu groß.", "limit");
  await orm.insert(steps_).values({
    id: stepId,
    run_id: runId,
    node_id: s.triggerNode.id,
    iteration: "",
    via: "",
    status: "succeeded",
    due_at: now,
    port: "out",
    input: s.testGraph ? JSON.stringify({ graph: s.testGraph, ...(!!s.testOptions && { options: s.testOptions }) }) : null,
    output,
    started_at: now,
    finished_at: now,
    created_at: now,
  });
  if (s.testGraph) rememberGraph(versionId, s.testGraph);
  noteWorkflow("started");
  if (!s.noSuccessors && !(await enqueueSuccessors(runId, s.graph, s.triggerNode.id, "out", stepId, ""))) await finishIfDone(runId, s.mode === "live" ? { pageId: s.page.id } : null);
  if (s.mode === "live") {
    // The last real event of each trigger, shortened, for test runs (§4.1);
    // of a booking not who the visitor is.
    const [wf] = await orm.select({ last_events: workflows_.last_events }).from(workflows_).where(eq(workflows_.page_id, s.page.id)).limit(1);
    const last: Record<string, { at: number; runId: string; output: StartRun["triggerValue"] }> = JSON.parse(wf?.last_events || "{}");
    const shortened = output.length > 20_000 ? null : s.triggerValue;
    last[s.triggerNode.id] = { at: now, runId, output: s.triggerNode.type.startsWith("trigger.booking.") ? keptOutput(s.triggerValue) : shortened };
    await orm.update(workflows_).set({ last_events: JSON.stringify(last) }).where(eq(workflows_.page_id, s.page.id));
  }
  return runId;
}
