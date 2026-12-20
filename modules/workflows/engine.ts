// The workflow engine (docs/specs/workflows.md §8): runs, their steps, and
// how one step runs – the effect and the step's end in one transaction,
// fenced by the lease token (exactly once for everything inside Flowplan's
// database, §8.5), successors queued in the same transaction (idempotent
// through UNIQUE(run_id,node_id,iteration,via)), the run finished when no
// step is open any more. Retries with backoff for transient errors; the
// node's onError decides what happens after that.
import { errorMessage } from "@/modules/platform/error-message";
import { z } from "zod";
import type { WorkflowRow, RunRow } from "@/modules/workflows/workflow-rows";
export type { WorkflowRow, RunRow } from "@/modules/workflows/workflow-rows";
import { DEFAULT_LOCALE, isLocale } from "@/modules/i18n/i18n";
import { and, count, eq, gt, inArray, max, notExists, sql as q } from "drizzle-orm";
import { id, inSavepoint, lockFor, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { workflowApprovalsTable } from "@/modules/platform/db-schema/workflow-approvals";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workflowStepsTable } from "./db-schema/workflow-steps";
import { redactSecrets } from "@/modules/platform/redact";
import { recordUrl } from "@/modules/notifications/notification-events";
import type { Identity, Page } from "@/modules/shared/types";
import { userLocale } from "@/modules/platform/user-locale";
import type { Locale } from "@/modules/i18n/i18n";
import { nodeSpec, skipPort } from "./catalog";
import { innermostLoops, outgoing, type WorkflowGraph, type WorkflowNode } from "./graph";
import { graphOf, testOptions } from "./graph-store";
import { registeredExternalNodes, registeredNodeImpls } from "./node-registry";
import { isNumericCell, isWorkflowText, personValue } from "./nodes/data";
import type { EmitInput } from "./events";
import { triggerOutput, type WorkflowEvent } from "./nodes/triggers";
import { FAR, StepError, type ErrorKind, type NodeResult, type NodeRun } from "./nodes/types";
import { PlaceholderError, renderText, type RenderScope } from "./placeholders";
import { ValueError } from "./values";
import { withinRun } from "./context";
import { lower, workflowLimits } from "@/modules/platform/limits";
import { mayObserve, runnerIdentity, runnerProblem } from "./runner";
import { builtins, type InlineFailure, flushInline, inlineBatch, walkInline } from "./inline";
import { OUTPUT_LIMIT, createRun, enqueueSuccessors, finishIfDone, queueStep } from "./run-create";

export { createRun, type StartRun } from "./run-create";
import { noteWorkflow } from "./monitoring";
import { cancelApprovals, cancelOpenSteps, failRun, OPEN, pauseWorkflow } from "./run-control";
import { wakeAfterCommit } from "./wake";
import { noteLimit } from "./notices";

// The lease of a claimed step (§8.3); FLOWPLAN_WORKFLOW_LEASE_MS shortens it for tests.
export const LEASE_MS = Number(process.env.FLOWPLAN_WORKFLOW_LEASE_MS) || 2 * 60_000;
const steps_ = workflowStepsTable;
const runs_ = workflowRunsTable;
const workflows_ = workflowsTable;
const approvals_ = workflowApprovalsTable;
export type StepRow = {
  id: string;
  run_id: string;
  node_id: string;
  iteration: string;
  via: string;
  status: string;
  attempt: number;
  due_at: number;
  lease_until: number;
  lease_token: string | null;
  claimed_by: string | null;
};
class LeaseLost extends Error {}

const loopsOf = new Map<WorkflowGraph, Map<string, string>>();
// The innermost For-each of every node in a body (cached per graph).
export function loopOf(graph: WorkflowGraph, nodeId: string) {
  let m = loopsOf.get(graph);
  if (!m) {
    if (loopsOf.size > 500) loopsOf.clear();
    m = innermostLoops(graph);
    loopsOf.set(graph, m);
  }
  return m.get(nodeId);
}
/* ---------- Errors ---------- */

export function errorKind(error: InlineFailure["error"]): ErrorKind {
  if (error instanceof StepError) return error.kind;
  if (error instanceof PlaceholderError || error instanceof ValueError) return "validation";
  const status = z.object({ status: z.number() }).safeParse(error).data?.status;
  if (status === 403 || status === 423) return "permission";
  if (status && status >= 400 && status < 500) return "validation";
  return "transient";
}
const errorText = (error: InlineFailure["error"]) => redactSecrets(errorMessage(error) || z.string().safeParse(error).data || "Unknown error").slice(0, 2000);
// Backoff (§8.6): 30 s · 2^attempt + up to 20 %, at most an hour; internal
// nodes (database conflicts) retry quickly.
export function backoff(attempt: number, internal: boolean, retryAfterMs?: number) {
  if (retryAfterMs) return Math.min(3_600_000, retryAfterMs);
  const base = (internal ? 1000 : 30_000) * 2 ** attempt;
  return Math.min(3_600_000, Math.round(base * (1 + Math.random() * 0.2)));
}
const defaultRetries = (node: WorkflowNode) => node.onError?.retry ?? (registeredExternalNodes().has(node.type) ? 2 : 3);

/* ---------- Scope ---------- */

const truncateValue = (v: RenderScope["values"][string]): RenderScope["values"][string] => {
  if (isWorkflowText(v)) return v.length > 2000 ? v.slice(0, 2000) + "…" : v;
  if (Array.isArray(v)) return v.slice(0, 50).map(truncateValue);
  if (z.util.isObject(v)) return Object.fromEntries(Object.entries(v).slice(0, 100).map(([k, x]) => [k, truncateValue(x)]));
  return v;
};
// What a node got, shown in the run (placeholders rendered, shortened, §8.9).
function inputPreview(config: WorkflowNode["config"], scope: RenderScope, warnings: string[]) {
  const render = (v: RenderScope["values"][string]): RenderScope["values"][string] => {
    if (isWorkflowText(v) && v.includes("{{"))
      try {
        return renderText(v, { ...scope, warn: undefined });
      } catch {
        return v;
      }
    if (Array.isArray(v)) return v.map(render);
    if (z.util.isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, render(x)]));
    return v;
  };
  let text = JSON.stringify({ config: truncateValue(render(config)), ...(!!warnings.length && { warnings }) });
  if (text.length > 32_000) text = JSON.stringify({ config: "…", ...(!!warnings.length && { warnings }) });
  return text;
}

type RunInfo = { id: string; page: Page; workspaceId: string; mode: RunRow["mode"]; depth: number; triggerNodeId: string; runner: Identity | null; graph: WorkflowGraph };
// $item and $index of a step in a For-each body: its innermost loop's
// items (on the loop's step, on this step's path) at the iteration's index.
function loopValues(graph: WorkflowGraph, nodeId: string, iteration: string, values: RenderScope["values"]) {
  const loop = loopOf(graph, nodeId);
  if (!loop || !iteration) return {};
  const index = Number(iteration.split(".").at(-1));
  const state = values[loop];
  const items = z.util.isObject(state) ? state.items : undefined;
  const item = Array.isArray(items) || isWorkflowText(items) || z.util.isObject(items) ? items[index] : null;
  return { $item: item ?? null, $index: index };
}
// The moment $today stands for in a run: when the run started – or, after
// a wait or an approval, when it went on. Every step of a run that passes
// midnight (a slow AI answer, retries) then means the same day: a night
// run that reads "today" and appends to "today" never splits across two
// journal days.
async function dayAnchor(info: RunInfo) {
  const started = (await orm.select({ created_at: runs_.created_at }).from(runs_).where(eq(runs_.id, info.id)).limit(1))[0]?.created_at;
  let at = isNumericCell(started) && Number.isFinite(started) ? started : Date.now();
  const waits = info.graph.nodes.filter((n) => n.type === "logic.wait" || n.type === "logic.approval").map((n) => n.id);
  if (waits.length) {
    const resumed = (
      await orm
        .select({ at: max(steps_.finished_at) })
        .from(steps_)
        .where(and(eq(steps_.run_id, info.id), eq(steps_.status, "succeeded"), inArray(steps_.node_id, waits)))
    )[0]?.at;
    if (isNumericCell(resumed) && resumed > at) at = resumed;
  }
  return Math.min(at, Date.now());
}
// A workflow's own language, when it is one the fork offers (a stored de or fr counts as none).
const graphLocale = (graph: WorkflowGraph): Locale | undefined => (isLocale(graph.settings.locale) ? graph.settings.locale : undefined);
async function scopeFor(info: RunInfo, values: RenderScope["values"], warnings: string[]): Promise<RenderScope> {
  const tz = info.graph.settings.timeZone || "UTC";
  const locale = graphLocale(info.graph) || (info.runner ? await userLocale(info.runner.id) : DEFAULT_LOCALE);
  return {
    values: {
      ...values,
      $trigger: values[info.triggerNodeId],
      $run: { id: info.id, url: `${recordUrl(info.page.id)}&run=${info.id}`, mode: info.mode },
      $workflow: { id: info.page.id, title: info.page.title, url: recordUrl(info.page.id) },
      $runner: info.runner ? await personValue(info.runner.id, info.workspaceId) : null,
      ...builtins(tz, await dayAnchor(info)),
    },
    timeZone: tz,
    locale,
    warn: (m) => warnings.length < 20 && warnings.push(m),
  };
}
// The outputs of the steps on this step's path (via pointers back to the
// trigger): a node on another branch has no value here (§7.1).
async function pathValues(runId: string, via: string, triggerNodeId: string) {
  const steps = await orm
    .select({ id: steps_.id, node_id: steps_.node_id, via: steps_.via, output: steps_.output, status: steps_.status })
    .from(steps_)
    .where(eq(steps_.run_id, runId));
  const byId = new Map(steps.map((s) => [s.id, s]));
  const values: RenderScope["values"] = {};
  type Reference = { id?: string } | null;
  let triggerValue: { record?: { id?: string; database?: Reference } | null; page?: Reference; actor?: Reference; startedBy?: Reference } | undefined;
  const seen = new Set<string>();
  let current = byId.get(via);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.output && !(current.node_id in values)) {
      if (current.node_id === triggerNodeId) {
        triggerValue = JSON.parse(current.output);
        values[current.node_id] = triggerValue;
      } else values[current.node_id] = JSON.parse(current.output);
    }
    current = byId.get(current.via);
  }
  return { values, triggerValue };
}

/* ---------- Runs ---------- */

// The limits a live run must pass before it starts (§8.8): cascade depth,
// runs per minute of the workflow and the workspace. Counted under a lock
// per workflow (an advisory lock on PostgreSQL).
export async function admitLiveRun(pageId: string, workspaceId: string, graph: WorkflowGraph, depth: number): Promise<"ok" | "cascade" | "throttled"> {
  const limits = await workflowLimits();
  if (depth > limits.cascadeDepth) {
    noteWorkflow("cascade");
    await noteLimit(pageId, "cascade");
    return "cascade";
  }
  await lockFor(`wf-rate:${pageId}`);
  const since = Date.now() - 60_000;
  const perMinute = lower(limits.runsPerMinute, graph.settings.limits?.runsPerMinute);
  const [mine] = await orm.select({ n: count() }).from(runs_).where(and(eq(runs_.page_id, pageId), gt(runs_.created_at, since), eq(runs_.mode, "live")));
  const [all_] = await orm.select({ n: count() }).from(runs_).where(and(eq(runs_.workspace_id, workspaceId), gt(runs_.created_at, since), eq(runs_.mode, "live")));
  if (Number(mine?.n || 0) >= perMinute || Number(all_?.n || 0) >= limits.workspaceRunsPerMinute) {
    await orm.update(workflows_).set({ throttled: q`${workflows_.throttled}+1` }).where(eq(workflows_.page_id, pageId));
    noteWorkflow("throttled");
    await noteLimit(pageId, "throttled");
    return "throttled";
  }
  return "ok";
}

// A live run from an event (the dispatcher, the immediate part, manual
// starts): the person it runs as must still be allowed (else the workflow
// pauses) and see what the event is about.
export async function startLiveRun(input: {
  workflow: WorkflowRow;
  page: Page;
  graph: WorkflowGraph;
  node: WorkflowNode;
  event: Pick<WorkflowEvent, "id" | "workspace_id" | "page_id" | "row_id" | "actor_id" | "depth" | "origin_run_id">;
  payload: NonNullable<EmitInput["payload"]>;
  // Checked by the caller already (manual starts check their own rights).
  skipObserve?: boolean;
}): Promise<string | null> {
  const runner = await runnerIdentity(input.workflow.runner_id);
  const problem = await runnerProblem(input.page, runner);
  if (problem) {
    await pauseWorkflow(input.page.id, { status: "paused", reason: problem, by: null });
    return null;
  }
  if (!input.skipObserve && !(await mayObserve(runner, input.event.page_id, input.event.row_id))) return null;
  if ((await admitLiveRun(input.page.id, input.workflow.workspace_id, input.graph, input.event.depth)) !== "ok") return null;
  const triggerValue = await triggerOutput(input.node.type, input.event, input.payload, runner, { timeZone: input.graph.settings.timeZone, locale: graphLocale(input.graph) });
  return await createRun({
    workflow: input.workflow,
    page: input.page,
    versionId: input.workflow.active_version_id!,
    graph: input.graph,
    triggerNode: input.node,
    triggerValue,
    mode: "live",
    runnerId: runner!.id,
    eventId: input.event.id || null,
    depth: input.event.depth,
    originRunId: input.event.origin_run_id,
  });
}

// A workflow's immediate part (modules/workflows/inline.ts): the run is created
// in the write's transaction, its inline nodes run right away (in a
// savepoint: a failing node undoes only this workflow's part), the first
// other node is queued.
export async function startInlineRun(input: {
  trigger: { page_id: string; version_id: string; runner_id: string | null };
  graph: WorkflowGraph;
  node: WorkflowNode;
  event: WorkflowEvent;
  payload: NonNullable<EmitInput["payload"]>;
  actor: Identity | null;
  record: { page: Page; rowId: string };
}): Promise<boolean> {
  // raw: whole rows of workflows and pages, handed on to the run as WorkflowRow and Page.
  const workflow = await one<WorkflowRow>("SELECT * FROM workflows WHERE page_id=?", input.trigger.page_id);
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", input.trigger.page_id);
  if (!workflow || !page) return false;
  const runner = await runnerIdentity(workflow.runner_id);
  const problem = await runnerProblem(page, runner);
  if (problem) {
    await pauseWorkflow(page.id, { status: "paused", reason: problem, by: null });
    return false;
  }
  if (!(await mayObserve(runner, input.record.page.id, input.record.rowId))) return false;
  if ((await admitLiveRun(page.id, workflow.workspace_id, input.graph, input.event.depth)) !== "ok") return false;
  const triggerValue = await triggerOutput(input.node.type, input.event, input.payload, runner, { timeZone: input.graph.settings.timeZone, locale: graphLocale(input.graph) });
  const runId = await createRunWithoutSuccessors({ workflow, page, graph: input.graph, node: input.node, triggerValue, runner: runner!, event: input.event });
  const triggerStep = (await orm.select({ id: steps_.id }).from(steps_).where(and(eq(steps_.run_id, runId), eq(steps_.node_id, input.node.id))).limit(1))[0]!.id;
  const info: RunInfo = { id: runId, page, workspaceId: workflow.workspace_id, mode: "live", depth: input.event.depth, triggerNodeId: input.node.id, runner, graph: input.graph };
  const warnings: string[] = [];
  const scope = await scopeFor(info, { [input.node.id]: triggerValue }, warnings);
  const batch = await inlineBatch(input.record.page, input.record.rowId);
  if (!batch) return false;
  const stepOf = new Map<string, string>([[input.node.id, triggerStep]]);
  const now = Date.now();
  type InlineOutcome = Awaited<ReturnType<typeof walkInline>>;
  const attempt: Pick<InlineOutcome, "failure"> = { failure: null };
  let outcome: InlineOutcome;
  try {
    outcome = await inSavepoint(async () => {
      const walked = await withinRun({ runId, pageId: page.id, depth: input.event.depth, mode: "live" }, () =>
        walkInline({
          graph: input.graph,
          triggerNode: input.node,
          triggerValue,
          values: scope.values,
          batch,
          base: {
            scope,
            runner,
            actor: input.actor,
            run: { id: runId, pageId: page.id, workspaceId: workflow.workspace_id, mode: "live", depth: input.event.depth, triggerNodeId: input.node.id },
            workflowPage: page,
            trigger: { pageId: input.record.page.id, rowId: input.record.rowId },
            inline: batch,
            warn: scope.warn!,
          },
        }),
      );
      if (walked.failure) {
        attempt.failure = walked.failure;
        throw walked.failure;
      }
      await flushInline(batch, runner);
      return walked;
    });
  } catch (error) {
    const { failure } = attempt;
    const message = errorText(failure?.error ?? error);
    const nodeId = failure?.node.id ?? null;
    if (failure)
      await orm.insert(steps_).values({
        id: id(),
        run_id: runId,
        node_id: failure.node.id,
        iteration: "",
        via: stepOf.get(failure.via) || triggerStep,
        status: "failed",
        due_at: now,
        error: message,
        error_kind: errorKind(failure.error),
        started_at: now,
        finished_at: now,
        created_at: now,
      });
    await failRun(runId, nodeId, message, failure ? errorKind(failure.error) : "transient");
    return true;
  }
  for (const r of outcome.ran) {
    const sid = id();
    stepOf.set(r.node.id, sid);
    await orm
      .insert(steps_)
      .values({
        id: sid,
        run_id: runId,
        node_id: r.node.id,
        iteration: "",
        via: stepOf.get(r.via) || triggerStep,
        status: r.node.disabled ? "skipped" : "succeeded",
        due_at: now,
        port: r.port,
        input: inputPreview(r.node.config, scope, warnings),
        output: JSON.stringify(r.output ?? {}),
        started_at: now,
        finished_at: now,
        created_at: now,
      })
      .onConflictDoNothing({ target: [steps_.run_id, steps_.node_id, steps_.iteration, steps_.via] });
  }
  await orm.update(runs_).set({ steps: q`${runs_.steps}+${outcome.ran.length}` }).where(eq(runs_.id, runId));
  if (outcome.stopped) {
    if (outcome.stopped.result === "failed") await failRun(runId, null, outcome.stopped.message || "Beendet.", "validation");
    else {
      await cancelOpenSteps(runId);
      await orm.update(runs_).set({ status: "succeeded", finished_at: Date.now(), error: outcome.stopped.message || null }).where(and(eq(runs_.id, runId), eq(runs_.status, "running")));
    }
    return true;
  }
  for (const next of outcome.queued) await queueStep({ run_id: runId, node_id: next.node.id, iteration: "", via: stepOf.get(next.via) || triggerStep, now });
  if (!outcome.queued.length) await finishIfDone(runId, { pageId: page.id });
  else wakeAfterCommit();
  return true;
}
async function createRunWithoutSuccessors(s: { workflow: WorkflowRow; page: Page; graph: WorkflowGraph; node: WorkflowNode; triggerValue: unknown; runner: Identity; event: WorkflowEvent }) {
  return await createRun({
    workflow: s.workflow,
    page: s.page,
    versionId: s.workflow.active_version_id!,
    graph: s.graph,
    triggerNode: s.node,
    triggerValue: s.triggerValue,
    mode: "live",
    runnerId: s.runner.id,
    depth: s.event.depth,
    originRunId: s.event.origin_run_id,
    noSuccessors: true,
  });
}

/* ---------- One step ---------- */

// Checks the step still belongs to this claim and renews its lease; locks
// the step row until the commit (PostgreSQL). Throws LeaseLost otherwise.
// The step is still running under this claim (a null token binds `= NULL`
// and matches nothing, as before).
const held = (step: Pick<StepRow, "id" | "lease_token">) => and(eq(steps_.id, step.id), eq(steps_.lease_token, q`${step.lease_token}`), eq(steps_.status, "running"));
async function fence(step: StepRow, leaseMs = LEASE_MS) {
  const ok = await changes(orm.update(steps_).set({ lease_until: Date.now() + leaseMs }).where(held(step)));
  if (!ok) throw new LeaseLost();
}
async function completeStep(step: StepRow, runRow: RunRow, graph: WorkflowGraph, node: WorkflowNode, result: NodeResult, input: string, status: "succeeded" | "skipped" = "succeeded") {
  const now = Date.now();
  if ("wait" in result) return await waitStep(step, runRow, result, input);
  if ("loop" in result) return await startLoop(step, runRow, graph, node, result, input);
  const output = JSON.stringify(("output" in result ? result.output : null) ?? {});
  if (output.length > OUTPUT_LIMIT) throw new StepError("Ausgabe zu groß.", "limit");
  const port = "port" in result ? result.port : "";
  const done = await changes(
    orm
      .update(steps_)
      .set({ status, port, input, output, error: null, error_kind: null, finished_at: now, lease_token: null, lease_until: 0 })
      .where(held(step)),
  );
  if (!done) throw new LeaseLost();
  await addStep(runRow.id);
  await afterStep(step, runRow, graph, node, result, port);
}
// One more step counted for the run.
async function addStep(runId: string) {
  await orm.update(runs_).set({ steps: q`${runs_.steps}+1` }).where(eq(runs_.id, runId));
}
// What follows a finished step (also an approval decided by a person): the
// successors, the For-each bookkeeping, the end of the run.
export async function afterStep(step: Pick<StepRow, "id" | "iteration" | "via">, runRow: RunRow, graph: WorkflowGraph, node: WorkflowNode, result: NodeResult, port: string) {
  const now = Date.now();
  const loop = loopOf(graph, node.id);
  if ("stop" in result) {
    // In a For-each body a stop ends the iteration, not the run.
    if (loop) await loopProgress(runRow, graph, step, node, -1, "output" in result ? result.output : { stopped: result.stop, message: result.message });
    else if (result.stop === "failed") await failRun(runRow.id, node.id, result.message || "Beendet.", "validation");
    else {
      await cancelOpenSteps(runRow.id);
      await orm.update(runs_).set({ status: "succeeded", finished_at: now, error: result.message || null }).where(and(eq(runs_.id, runRow.id), inArray(runs_.status, OPEN)));
    }
    return;
  }
  const n = await enqueueSuccessors(runRow.id, graph, node.id, port, step.id, step.iteration);
  if (loop) await loopProgress(runRow, graph, step, node, n - 1, "output" in result ? result.output : null);
  await finishIfDone(runRow.id, runRow.mode === "live" ? { pageId: runRow.page_id } : null);
}
// A wait or an approval: the step waits, no worker holds it (§8.7).
async function waitStep(step: StepRow, runRow: RunRow, result: { wait: number; state: unknown }, input: string) {
  const state = JSON.stringify(result.state ?? {});
  const done = await changes(
    orm
      .update(steps_)
      .set({ status: "waiting", due_at: Math.round(result.wait), input, output: state, error: null, error_kind: null, lease_token: null, lease_until: 0, claimed_by: null })
      .where(held(step)),
  );
  if (!done) throw new LeaseLost();
  await markWaiting(runRow.id);
}
// The run waits when none of its steps is queued or running.
async function markWaiting(runId: string) {
  await orm
    .update(runs_)
    .set({ status: "waiting" })
    .where(
      and(
        eq(runs_.id, runId),
        eq(runs_.status, "running"),
        notExists(orm.select({ one: q`1` }).from(steps_).where(and(eq(steps_.run_id, runId), inArray(steps_.status, ["queued", "running"])))),
      ),
    );
}

/* ---------- For each (§8.7) ---------- */

type LoopState = {
  items: unknown[];
  count: number;
  mode: "sequential" | "parallel";
  parallel: number;
  // The next item to start, the open paths per running item, how many ended.
  next: number;
  open: Record<string, number>;
  ended: number;
  results: unknown[];
  warning?: string;
};
const shortResult = (v: LoopState["results"][number]) => {
  const t = JSON.stringify(v ?? null);
  return t.length > 4000 ? truncateValue(v) : v;
};
// Starts the iterations a loop may run now; returns the paths started.
async function startIterations(runId: string, graph: WorkflowGraph, loopStep: Pick<StepRow, "id" | "iteration">, loopNode: string, state: LoopState) {
  const prefix = loopStep.iteration ? `${loopStep.iteration}.` : "";
  const edges = outgoing(graph, loopNode, "item");
  const room = state.mode === "parallel" ? state.parallel : 1;
  const now = Date.now();
  while (state.next < state.count && Object.keys(state.open).length < room) {
    const i = state.next++;
    if (!edges.length) {
      state.ended++;
      continue;
    }
    state.open[String(i)] = edges.length;
    for (const edge of edges) await queueStep({ run_id: runId, node_id: edge.to.node, iteration: `${prefix}${i}`, via: loopStep.id, now });
  }
}
async function startLoop(step: StepRow, runRow: RunRow, graph: WorkflowGraph, node: WorkflowNode, result: { loop: unknown[]; warning?: string }, input: string) {
  const c: { mode?: "sequential" | "parallel"; parallel?: number } = node.config;
  const state: LoopState = {
    items: result.loop,
    count: result.loop.length,
    mode: c.mode === "parallel" ? "parallel" : "sequential",
    parallel: Math.max(1, Math.min(5, Number(c.parallel) || 5)),
    next: 0,
    open: {},
    ended: 0,
    results: [],
    ...(!!result.warning && { warning: result.warning }),
  };
  await startIterations(runRow.id, graph, step, node.id, state);
  const output = JSON.stringify(state);
  if (output.length > OUTPUT_LIMIT) throw new StepError("Ausgabe zu groß.", "limit");
  const done = await changes(
    orm
      .update(steps_)
      .set({
        status: "waiting",
        due_at: FAR,
        input,
        output,
        open_children: Object.values(state.open).reduce((a, b) => a + b, 0),
        error: null,
        error_kind: null,
        lease_token: null,
        lease_until: 0,
        claimed_by: null,
      })
      .where(held(step)),
  );
  if (!done) throw new LeaseLost();
  await addStep(runRow.id);
  if (state.ended >= state.count) await endLoop(runRow, graph, step, node, state);
}
// A step in a loop body finished: `delta` paths more (successors − 1) for
// its item. An item whose paths all ended frees a place for the next; when
// every item ended, the loop goes on through "done".
async function loopProgress(runRow: RunRow, graph: WorkflowGraph, step: Pick<StepRow, "id" | "iteration" | "via">, node: WorkflowNode, delta: number, output: LoopState["results"][number]) {
  const loopNode = loopOf(graph, node.id);
  if (!loopNode || !step.iteration) return;
  // The loop's step lies on this step's path.
  let via = step.via;
  let loopStep: { id: string; node_id: string; via: string; iteration: string } | undefined;
  for (let hops = 0; via && hops < 2000; hops++) {
    const [s] = await orm.select({ id: steps_.id, node_id: steps_.node_id, via: steps_.via, iteration: steps_.iteration }).from(steps_).where(eq(steps_.id, via)).limit(1);
    if (!s) break;
    if (s.node_id === loopNode) {
      loopStep = s;
      break;
    }
    via = s.via;
  }
  if (!loopStep) return;
  // Locked until the commit: parallel items count one after the other.
  await orm.update(steps_).set({ open_children: q`${steps_.open_children}` }).where(eq(steps_.id, loopStep.id));
  const [row] = await orm.select({ status: steps_.status, output: steps_.output }).from(steps_).where(eq(steps_.id, loopStep.id)).limit(1);
  if (!row || row.status !== "waiting") return;
  const state: LoopState = JSON.parse(row.output!);
  const index = step.iteration.split(".").at(-1)!;
  if (output !== null && output !== undefined) state.results[Number(index)] = shortResult(output);
  state.open[index] = (state.open[index] ?? 0) + delta;
  if (state.open[index] <= 0) {
    delete state.open[index];
    state.ended++;
    await startIterations(runRow.id, graph, loopStep, loopNode, state);
  }
  const loopGraphNode = graph.nodes.find((n) => n.id === loopNode)!;
  if (state.ended >= state.count && !Object.keys(state.open).length) return await endLoop(runRow, graph, loopStep, loopGraphNode, state);
  await orm
    .update(steps_)
    .set({ output: JSON.stringify(state), open_children: Object.values(state.open).reduce((a, b) => a + b, 0) })
    .where(eq(steps_.id, loopStep.id));
}
async function endLoop(runRow: RunRow, graph: WorkflowGraph, loopStep: Pick<StepRow, "id" | "iteration" | "via">, node: WorkflowNode, state: LoopState) {
  const output = { count: state.count, results: state.results.slice(0, state.count).map((r) => r ?? null), ...(!!state.warning && { warning: state.warning }) };
  let text = JSON.stringify(output);
  if (text.length > OUTPUT_LIMIT) text = JSON.stringify({ count: state.count, results: [], warning: "Ergebnisse zu groß." });
  await orm
    .update(steps_)
    .set({ status: "succeeded", port: "done", output: text, open_children: 0, finished_at: Date.now() })
    .where(and(eq(steps_.id, loopStep.id), eq(steps_.status, "waiting")));
  await afterStep(loopStep, runRow, graph, node, { port: "done", output: JSON.parse(text) }, "done");
}

// Puts a claimed step back (paused workflow, held run): no attempt used.
async function release(step: StepRow) {
  await orm.update(steps_).set({ status: "queued", lease_token: null, lease_until: 0, claimed_by: null }).where(held(step));
}

// A claimed step fails before it ran.
async function failClaimed(step: StepRow, error: string, kind: ErrorKind) {
  await orm
    .update(steps_)
    .set({ status: "failed", error, error_kind: kind, finished_at: Date.now(), lease_token: null })
    .where(and(eq(steps_.id, step.id), eq(steps_.lease_token, q`${step.lease_token}`)));
}
// Runs one claimed step to its end (modules/workflows/queue.ts claims it).
export async function executeStep(step: StepRow): Promise<void> {
  // raw: whole rows of the run, page and workflow, read as RunRow, Page and WorkflowRow and handed on to the nodes.
  const runRow = await one<RunRow>("SELECT * FROM workflow_runs WHERE id=?", step.run_id);
  if (!runRow || ["succeeded", "failed", "cancelled"].includes(runRow.status)) {
    await orm
      .update(steps_)
      .set({ status: "cancelled", finished_at: Date.now(), lease_token: null })
      .where(and(eq(steps_.id, step.id), eq(steps_.lease_token, q`${step.lease_token}`)));
    return;
  }
  if (runRow.status === "held") return await release(step);
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", runRow.page_id);
  const workflow = await one<WorkflowRow>("SELECT * FROM workflows WHERE page_id=?", runRow.page_id);
  if (!page || !workflow) return;
  if (runRow.mode === "live" && (workflow.status !== "active" || page.deleted_at)) {
    await transaction(async () => {
      await orm.update(runs_).set({ status: "held" }).where(and(eq(runs_.id, runRow.id), inArray(runs_.status, OPEN)));
      await release(step);
    });
    return;
  }
  const graph = await graphOf(runRow);
  const node = graph?.nodes.find((n) => n.id === step.node_id);
  if (!graph || !node) {
    await transaction(async () => failRun(runRow.id, step.node_id, "Knoten oder Version nicht gefunden.", "validation"));
    return;
  }
  // Who it runs as, checked before every step (§8.10): the person the run
  // started for (workflow_runs.runner_id) – a later activation by someone
  // else does not lend their rights to runs of a version they did not
  // approve; test runs as the tester.
  const runner = await runnerIdentity(runRow.runner_id);
  if (runRow.mode === "live") {
    const problem = await runnerProblem(page, runner);
    if (problem && runRow.runner_id !== workflow.runner_id) {
      // A run of an earlier runner who may no longer run it: it ends here,
      // the workflow (now run by someone else) goes on.
      await transaction(async () => {
        await failClaimed(step, problem, "permission");
        await failRun(runRow.id, node.id, problem, "permission");
      });
      return;
    }
    if (problem) {
        await transaction(async () => {
        await pauseWorkflow(page.id, { status: "paused", reason: problem, by: null });
        await release(step);
      });
      return;
    }
  } else if (!runner) {
    await transaction(async () => failRun(runRow.id, node.id, "Die testende Person gibt es nicht mehr.", "permission"));
    return;
  }
  const limits = await workflowLimits();
  if (runRow.steps >= lower(limits.stepsPerRun, graph.settings.limits?.stepsPerRun)) {
    await transaction(async () => {
      await failClaimed(step, "Schrittgrenze erreicht.", "limit");
      await failRun(runRow.id, node.id, "Schrittgrenze erreicht.", "limit");
    });
    return;
  }
  const info: RunInfo = { id: runRow.id, page, workspaceId: runRow.workspace_id, mode: runRow.mode, depth: runRow.depth, triggerNodeId: runRow.trigger_node_id, runner, graph };
  const warnings: string[] = [];
  const { values, triggerValue } = await pathValues(runRow.id, step.via, runRow.trigger_node_id);
  const scope = await scopeFor(info, { ...values, ...loopValues(graph, node.id, step.iteration, values) }, warnings);
  // A step taken up again after it waited: what it stored then.
  // (Waits and approvals store their state with "$wait" in the output.)
  const [stored] = await orm.select({ output: steps_.output }).from(steps_).where(eq(steps_.id, step.id)).limit(1);
  const kept: NodeRun["resume"] = stored?.output ? JSON.parse(stored.output) : null;
  const resume = z.util.isObject(kept) && kept.$wait ? kept : undefined;
  const trigger = {
    pageId: triggerValue?.record?.database?.id ?? triggerValue?.page?.id ?? null,
    rowId: triggerValue?.record?.id ?? null,
  };
  const actorId = triggerValue?.actor?.id ?? triggerValue?.startedBy?.id;
  const actor = actorId ? await runnerIdentity(actorId) : null;
  const spec = nodeSpec(node.type);
  const impl = registeredNodeImpls()[node.type];
  try {
    if (!spec || !impl) throw new StepError(`Knotentyp ${node.type} ist hier nicht verfügbar.`, "validation");
    const parsedConfig = spec.config.safeParse(node.config);
    if (!parsedConfig.success || !z.util.isObject(parsedConfig.data)) throw new StepError("Ungültige Einstellungen.", "validation");
    const ctx: NodeRun = {
      graph,
      node,
      config: parsedConfig.data,
      scope,
      runner,
      actor,
      run: { id: runRow.id, pageId: page.id, workspaceId: runRow.workspace_id, mode: runRow.mode, depth: runRow.depth, triggerNodeId: runRow.trigger_node_id },
      workflowPage: page,
      trigger,
      warn: scope.warn!,
      attempt: step.attempt,
      iteration: step.iteration,
      stepId: step.id,
      resume,
      options: runRow.mode === "live" ? {} : await testOptions(runRow),
    };
    const runContext = { runId: runRow.id, pageId: page.id, depth: runRow.depth, mode: runRow.mode };
    if (node.disabled) {
      await transaction(async () => {
        await fence(step);
        await completeStep(step, runRow, graph, node, { port: skipPort(node.type), output: {} }, inputPreview(node.config, scope, warnings), "skipped");
      });
      return;
    }
    if (registeredExternalNodes().has(node.type)) {
      // Outside a transaction (no long write lock), then finished with the
      // lease check; the lease is renewed every 30 s meanwhile (§8.3).
      const renew = setInterval(
        () =>
          orm
            .update(steps_)
            .set({ lease_until: Date.now() + LEASE_MS })
            .where(held(step))
            .catch(() => console.warn("Workflow lease renewal failed")),
        Math.min(30_000, LEASE_MS / 3),
      );
      renew.unref?.();
      let result: NodeResult;
      try {
        result = await withinRun(runContext, () => impl(ctx));
      } finally {
        clearInterval(renew);
      }
      await transaction(async () => {
        await fence(step);
        await completeStep(step, runRow, graph, node, result, inputPreview(node.config, scope, warnings));
      });
    } else
      // As the runner: what the step leaves to the commit (the mirrored side
      // of two-way relations, #1342) is checked and written with their rights.
      await transaction(async () => {
        await fence(step);
        const result = await withinRun(runContext, () => impl(ctx));
        await completeStep(step, runRow, graph, node, result, inputPreview(node.config, scope, warnings));
      }, runner ?? undefined);
  } catch (error) {
    if (error instanceof LeaseLost) return;
    await handleFailure(step, runRow, graph, node, error, inputPreview(node.config, scope, warnings)).catch((e) => {
      if (!(e instanceof LeaseLost)) throw e;
    });
  }
}

async function handleFailure(step: StepRow, runRow: RunRow, graph: WorkflowGraph, node: WorkflowNode, error: InlineFailure["error"], input: string) {
  const kind = errorKind(error);
  const message = errorText(error);
  const retries = defaultRetries(node);
  await transaction(async () => {
    await fence(step);
    if (kind === "transient" && step.attempt < retries) {
      const retryAfterMs = z.object({ retryAfterMs: z.number() }).safeParse(error).data?.retryAfterMs;
      await orm
        .update(steps_)
        .set({
          status: "queued",
          attempt: q`${steps_.attempt}+1`,
          due_at: Date.now() + backoff(step.attempt, !registeredExternalNodes().has(node.type), retryAfterMs),
          lease_token: null,
          lease_until: 0,
          claimed_by: null,
          error: message,
          error_kind: kind,
        })
        .where(eq(steps_.id, step.id));
      return;
    }
    const then = node.onError?.then ?? "fail";
    if (then === "port" || then === "continue") {
      // An approval or a loop left by an error: nothing of it stays open.
      await cancelApprovals(eq(approvals_.step_id, step.id));
      await completeStep(step, runRow, graph, node, then === "port" ? { port: "error", output: { error: message, kind } } : { port: skipPort(node.type), output: {} }, input);
      await orm.update(steps_).set({ error: message, error_kind: kind }).where(eq(steps_.id, step.id));
      return;
    }
    await orm
      .update(steps_)
      .set({ status: "failed", input, error: message, error_kind: kind, finished_at: Date.now(), lease_token: null, lease_until: 0 })
      .where(eq(steps_.id, step.id));
    await failRun(runRow.id, node.id, message, kind, step.id);
  });
}
