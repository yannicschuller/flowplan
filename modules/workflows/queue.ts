// The queue of workflow steps (docs/specs/workflows.md §8.3): every
// instance claims due steps (FOR UPDATE SKIP LOCKED on PostgreSQL, one
// statement on SQLite) with a lease and a fencing token, runs up to
// FLOWPLAN_WORKFLOW_WORKERS at once, and is woken locally right away, by
// the other instances over the cluster bus, by a timer on the next due
// step and by polling every 5 s (Redis is never needed for correctness).
// A sweeper puts steps whose lease ran out back into the queue; a stopping
// instance claims nothing more, lets its running steps finish within the
// shutdown budget (modules/platform/cluster/runtime.ts) and gives back the leases of
// those still running then.
import { randomUUID } from "node:crypto";
import { and, eq, inArray, lt, sql as q } from "drizzle-orm";
import { all, one, sql } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowStepsTable } from "./db-schema/workflow-steps";
import { instanceId } from "@/modules/platform/cluster/config";
import { onBus } from "@/modules/platform/cluster/bus";
import { onShutdown, onShutdownTask, SHUTDOWN_PHASE, untilDeadline } from "@/modules/platform/cluster/runtime";
import { backoff, executeStep, LEASE_MS, type StepRow } from "./engine";
// Loads the node implementations, which register themselves with
// ./node-registry.ts for the engine (this queue is the worker entry that
// runs their steps; instrumentation starts it).
import "./nodes/index";
// The command runner of the database rules' task actions
// (modules/platform/command-runner.ts) is not registered here: this queue is started
// by instrumentation, which loads modules/api/data-steps.ts (and with
// it the registration) first, and a step that writes a record runs
// its command through ./nodes/records.ts, whose lazy load of
// modules/api/api.ts registers it before the nested write. Importing
// api.ts here would only move the upward edge this slot removes.
import { dispatchEvents } from "./dispatch";
import { workflowLimits } from "@/modules/platform/limits";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { noteWorkflow } from "./monitoring";
import { setPump, wake } from "./wake";
import { startWorkflowSchedules } from "./schedules";
import { inArea } from "@/modules/platform/server-metrics";

type State = {
  active: number;
  pumping: boolean;
  again: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  poll: ReturnType<typeof setInterval> | null;
  sweep: ReturnType<typeof setInterval> | null;
  started: boolean;
  stopping: boolean;
  running: Set<Promise<void>>;
};
const holder: typeof globalThis & { flowplanWorkflowQueue?: State } = globalThis;
const state = (): State =>
  (holder.flowplanWorkflowQueue ??= { active: 0, pumping: false, again: false, timer: null, poll: null, sweep: null, started: false, stopping: false, running: new Set() });

// Claims up to `limit` due steps of runs that may run (workflow active, or a
// test), at most `parallel` running runs per workflow.
export async function claimSteps(limit: number, now = Date.now()): Promise<StepRow[]> {
  if (limit < 1) return [];
  const parallel = (await workflowLimits({ cached: true })).parallelRuns;
  const token = randomUUID();
  const lock = sql.name === "postgres" ? " FOR UPDATE OF s SKIP LOCKED" : "";
  // raw: the claim locks rows inside a subquery of UPDATE … RETURNING, which the builder and SQLite's bridge cannot take.
  const rows = await all<StepRow>(
    `UPDATE workflow_steps SET status='running',lease_token=?,lease_until=?,claimed_by=?,started_at=COALESCE(started_at,?)
      WHERE id IN (SELECT s.id FROM workflow_steps s
                     JOIN workflow_runs r ON r.id=s.run_id
                     JOIN workflows w ON w.page_id=r.page_id
                    WHERE s.status IN ('queued','waiting') AND s.due_at<=?
                      AND r.status IN ('queued','running','waiting')
                      AND (w.status='active' OR r.mode<>'live')
                      AND (r.status='running' OR (SELECT COUNT(*) FROM workflow_runs r2 WHERE r2.page_id=r.page_id AND r2.status='running') < ?)
                    ORDER BY s.due_at,s.seq LIMIT ${Math.floor(limit)}${lock})
      RETURNING id,run_id,node_id,iteration,via,status,attempt,due_at,lease_until,lease_token,claimed_by`,
    token,
    now + LEASE_MS,
    instanceId(),
    now,
    now,
    parallel,
  );
  if (rows.length) {
    noteWorkflow("claimed", rows.length);
    const r = workflowRunsTable;
    await orm
      .update(r)
      .set({ status: "running" })
      .where(and(inArray(r.status, ["queued", "waiting"]), inArray(r.id, [...new Set(rows.map((x) => x.run_id))])));
  }
  return rows;
}

// Steps whose lease ran out (a stopped or hung instance) go back into the
// queue with a new attempt and a backoff.
export async function sweepLeases(now = Date.now()) {
  const t = workflowStepsTable;
  const expired = await orm
    .select({ id: t.id, attempt: t.attempt, lease_token: t.lease_token })
    .from(t)
    .where(and(eq(t.status, "running"), lt(t.lease_until, now)))
    .limit(500);
  let swept = 0;
  for (const s of expired)
    swept += await changes(
      orm
        .update(t)
        .set({ status: "queued", attempt: q`${t.attempt}+1`, due_at: now + backoff(s.attempt, true), lease_token: null, lease_until: 0, claimed_by: null })
        .where(and(eq(t.id, s.id), eq(t.lease_token, q`${s.lease_token}`), eq(t.status, "running"), lt(t.lease_until, now))),
    );
  if (swept) noteWorkflow("swept", swept);
  return swept;
}
// A stopping instance gives its leases back (no attempt used).
export async function releaseLeases() {
  const t = workflowStepsTable;
  return await changes(
    orm
      .update(t)
      .set({ status: "queued", lease_token: null, lease_until: 0, claimed_by: null })
      .where(and(eq(t.status, "running"), eq(t.claimed_by, instanceId()))),
  );
}

// Whether anything is due: an undispatched event or a queued or waiting
// step. One indexed lookup each – an instance without workflows asks
// nothing more.
export async function workDue(now = Date.now()) {
  // raw: a sum of two counts over LIMIT 1 derived tables, which the builder has no form for.
  const row = await one<{ n: number }>(
    "SELECT (SELECT COUNT(*) FROM (SELECT 1 FROM workflow_events WHERE dispatched_at IS NULL AND due_at<=? AND lease_until<=? LIMIT 1) e) + (SELECT COUNT(*) FROM (SELECT 1 FROM workflow_steps WHERE status IN ('queued','waiting') AND due_at<=? LIMIT 1) s) n",
    now,
    now,
    now,
  );
  return Number(row?.n || 0) > 0;
}
// The next round of the queue in a macrotask of its own: on SQLite every
// statement settles at once, so rounds that keep finding work (a backlog,
// steps that complete at once and queue their successors) would otherwise
// run in one chain of microtasks and never give the event loop back.
const yieldLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
// Rounds of one pump before it hands over to the next wake.
const MAX_ROUNDS = 100;

async function pump() {
  const s = state();
  if (s.stopping) return;
  if (s.pumping) {
    s.again = true;
    return;
  }
  s.pumping = true;
  s.again = false;
  let rounds = 0;
  try {
    // Not while the instance moves (modules/instance/instance-read-only.ts): the steps
    // stay queued for the new instance.
    if (await workersPaused()) return;
    // Workflows switched off for the instance (#386, modules/feature-modules/instance-modules.ts):
    // nothing runs, queued steps and events stay as they are until they are
    // switched on again (checked on every round, also in cluster mode).
    if (await moduleOff("workflows")) return;
    // Nothing due: only the timer on what comes later.
    if (await workDue())
      do {
      s.again = false;
      if (rounds++) await yieldLoop();
      if (s.stopping) break;
      await dispatchEvents();
      const workers = (await workflowLimits({ cached: true })).workers;
      const free = workers - s.active;
      if (free <= 0) break;
      const steps = await claimSteps(free);
      for (const step of steps) {
        s.active++;
        const p = inArea("workflows", () => executeStep(step))
          .catch((error) => console.error("Workflow step failed", error))
          .finally(() => {
            s.active--;
            s.running.delete(p);
            wake();
          });
        s.running.add(p);
      }
      if (steps.length === free) s.again = true;
    } while (s.again && !s.stopping && rounds < MAX_ROUNDS);
  } catch (error) {
    console.error("Workflow queue", error);
  } finally {
    s.pumping = false;
  }
  // Still work after MAX_ROUNDS (or woken meanwhile): a new pump later.
  if (s.again && !s.stopping) {
    s.again = false;
    setTimeout(() => pump(), 0).unref?.();
    return;
  }
  await armTimer();
}
// A timer on the next due step or event (waits, backoffs, debounced events).
async function armTimer() {
  const s = state();
  if (s.stopping || !s.started) return;
  // raw: MIN over a UNION ALL of two tables, which the builder has no form for.
  const next = await one<{ at: number | null }>(
    "SELECT MIN(at) at FROM (SELECT MIN(due_at) at FROM workflow_steps WHERE status IN ('queued','waiting') UNION ALL SELECT MIN(due_at) at FROM workflow_events WHERE dispatched_at IS NULL) x",
  ).catch(() => {
    console.warn("Workflow timer lookup failed");
    return undefined;
  });
  if (s.timer) clearTimeout(s.timer);
  s.timer = null;
  if (!next?.at) return;
  const wait = Math.max(50, Math.min(60_000, Number(next.at) - Date.now()));
  s.timer = setTimeout(() => wake(), wait);
  s.timer.unref?.();
}

export function startWorkflowWorker() {
  const s = state();
  if (s.started) return;
  s.started = true;
  setPump(pump);
  onBus("workflow:wake", () => wake());
  s.poll = setInterval(() => wake(), Number(process.env.FLOWPLAN_WORKFLOW_POLL_MS) || 5_000);
  s.poll.unref?.();
  s.sweep = setInterval(
    () =>
      workersPaused()
        .then(async (paused) => {
          if (!paused && !(await moduleOff("workflows"))) await sweepLeases();
        })
        .catch(() => console.warn("Workflow lease sweep failed")),
    Number(process.env.FLOWPLAN_WORKFLOW_SWEEP_MS) || 60_000,
  );
  s.sweep.unref?.();
  // At once: no more claims. Then the running steps get the budget.
  onShutdown(() => haltWorkflowWorker());
  onShutdownTask("workflows", SHUTDOWN_PHASE.work, (deadline) => stopWorkflowWorker(deadline));
  startWorkflowSchedules();
  wake();
}
function haltWorkflowWorker() {
  const s = state();
  s.stopping = true;
  for (const t of [s.poll, s.sweep]) if (t) clearInterval(t);
  if (s.timer) clearTimeout(s.timer);
}
// Stops claiming; with a deadline the running steps may finish until then.
// The leases of steps still running are given back (no attempt used).
export async function stopWorkflowWorker(deadline = 0) {
  const s = state();
  haltWorkflowWorker();
  if (deadline > Date.now() && s.running.size) await untilDeadline(Promise.allSettled(s.running), deadline - 500);
  await releaseLeases().catch(() => console.warn("Workflow lease release failed"));
}

// Tests and scripts: dispatch events and run steps until nothing is due.
export async function drainWorkflows(options: { workers?: number; maxRounds?: number; now?: () => number } = {}) {
  const workers = options.workers ?? 4;
  let total = 0;
  for (let round = 0; round < (options.maxRounds ?? 1000); round++) {
    const now = options.now?.() ?? Date.now();
    const dispatched = await dispatchEvents(now);
    const steps = await claimSteps(workers, now);
    if (!steps.length && !dispatched) break;
    await Promise.all(steps.map((step) => executeStep(step)));
    total += steps.length;
  }
  return total;
}
