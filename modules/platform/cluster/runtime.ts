// Start and stop of an instance: the cluster pieces (instrumentation.ts) and
// a graceful shutdown in both modes. Readiness (modules/platform/cluster/health.ts) is
// false while the opening steps run and once the instance is stopping.
//
// Shutdown, in order (SIGTERM/SIGINT; Kubernetes sends SIGTERM after the
// preStop pause):
//   1. at once: readiness turns 503, no new leader rounds start, the open
//      server-sent event streams are closed (browsers reconnect through the
//      load balancer to another instance);
//   2. the HTTP server stops accepting connections and drains requests
//      before background work and file storage finish;
//   3. the shutdown tasks (onShutdownTask): running leader rounds and
//      workflow steps finish, the file uploads still under way and the due
//      object storage queue are drained, then the workflow leases, the lead
//      (fenced) and the heartbeat are given back, and the bus and the session
//      connection close.
// Everything is bounded by FLOWPLAN_SHUTDOWN_SECONDS (default 20, below the
// usual 30 s grace period); what is not done by then is left to the other
// instances (leases run out, the queue is claimed again).
import { clusterMode, instanceId, requireClusterConfig } from "./config";
import { closeBus, startBus, startLocalBus } from "./bus";
import { multiProcess, primaryProcess, processIndex, processTotal } from "./processes";
import { resignLeadership, startLeaderElection, stopDuties, waitForDuties } from "./leader";
import { startHeartbeat, stopHeartbeat } from "./instances";
import { closeSession } from "./pg-session";
import { releaseSingleInstance, singleInstanceGuarded, startSingleInstanceGuard } from "./single-instance";
import { noteStopSignal } from "../restarts/tracker";
import { errorMessage } from "../error-message";

// Phases of the shutdown tasks; tasks of one phase run side by side.
export const SHUTDOWN_PHASE = { http: 0, work: 10, files: 20, release: 30, close: 40 } as const;
type Task<Result = unknown> = { name: string; phase: number; run: (deadline: number) => Promise<Result> };
type State = {
  started: boolean;
  stopping: boolean;
  stoppingSince: number | null;
  closers: Set<() => void>;
  tasks: Map<string, Task>;
  shutdown?: Promise<void>;
  finish?: Promise<void>;
  deadline: number;
};
const holder: typeof globalThis & { flowplanRuntime?: State } = globalThis;
const state = (): State => (holder.flowplanRuntime ??= { started: false, stopping: false, stoppingSince: null, closers: new Set(), tasks: new Map(), deadline: 0 });

export const shuttingDown = () => state().stopping;
// Open server-sent event streams of this process (metrics).
export const liveStreamCount = () => state().closers.size;

// How long the whole shutdown may take, in ms.
export function shutdownBudgetMs(env: Record<string, string | undefined> = process.env) {
  const seconds = Number(env.FLOWPLAN_SHUTDOWN_SECONDS);
  return Math.round((Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : 20) * 1000);
}

// Something to end when the instance stops – an open server-sent event
// stream (the browser reconnects, through the load balancer, to another
// instance). Returns the function that forgets it again.
export function onShutdown(close: () => void) {
  const s = state();
  s.closers.add(close);
  return () => s.closers.delete(close);
}

// Work to finish before the process ends (see the order above). `run` gets
// the deadline (epoch ms) and should stop waiting by then; it is not
// awaited beyond it. A task registered again under the same name replaces
// the earlier one.
export function onShutdownTask<Result>(name: string, phase: number, run: Task<Result>["run"]) {
  state().tasks.set(name, { name, phase, run });
}

// Waits for `promise`, at most until `deadline`; true when it settled.
export async function untilDeadline(promise: Promise<unknown>, deadline: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const left = Math.max(0, deadline - Date.now());
  try {
    return await Promise.race([
      promise.then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), left);
        timer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Called first in instrumentation.ts. In cluster mode: the configuration
// check (the process exits with the reasons when something is missing),
// the bus, the leader election and the heartbeat. Outside it, on
// PostgreSQL: the check for a second instance on the same database. Both
// modes: SIGTERM and SIGINT end the instance gracefully.
export async function startInstance(options: { drainServer?: (deadline: number) => Promise<void>; pool?: () => { total: number; idle: number; waiting: number } | null; version?: string | null } = {}) {
  const s = state();
  if (s.started) return;
  s.started = true;
  let cluster = false;
  try {
    cluster = requireClusterConfig();
  } catch (error) {
    console.error(errorMessage(error) ?? "Cluster configuration check failed");
    process.exit(1);
  }
  // The standalone HTTP server drains before the work and file phases.
  if (options.drainServer) onShutdownTask("http-server", SHUTDOWN_PHASE.http, options.drainServer);
  for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130]] as const)
    process.once(signal, () => {
      // The exit marker "clean" for the restart history (modules/platform/restarts/tracker.ts).
      noteStopSignal(signal);
      stopInstance(signal).then(
        () => process.exit(code),
        () => {
          console.error("Graceful shutdown failed");
          process.exit(code);
        },
      );
    });
  if (!cluster) {
    // Several processes on this host (FLOWPLAN_PROCESSES): the bus between
    // them (modules/platform/cluster/processes.ts).
    if (multiProcess()) {
      console.log(`Process ${processIndex()} of ${processTotal()} (${primaryProcess() ? "primary: timed jobs and requests" : "requests"}), instance ${instanceId()}`);
      startLocalBus();
    }
    // PostgreSQL without cluster mode: warns when a second instance runs
    // against the same database (modules/platform/cluster/single-instance.ts) – process 1
    // of the host checks for all of them.
    if (primaryProcess()) startSingleInstanceGuard();
    return;
  }
  console.log(`Cluster mode: instance ${instanceId()}`);
  await startBus();
  startLeaderElection();
  startHeartbeat({
    ready: () => !s.stopping,
    extra: () => ({ pool: options.pool?.() ?? undefined, version: options.version ?? null }),
  });
}

// The tasks of the cluster pieces themselves, besides the registered ones:
// running leader rounds finish first; in cluster mode the lead and the
// heartbeat go back, then the bus and the session connections close.
function builtinTasks(): Task[] {
  const tasks: Task[] = [{ name: "leader-duties", phase: SHUTDOWN_PHASE.work, run: (deadline) => waitForDuties(deadline) }];
  if (singleInstanceGuarded()) tasks.push({ name: "single-instance", phase: SHUTDOWN_PHASE.release, run: () => releaseSingleInstance() });
  if (clusterMode())
    tasks.push(
      { name: "leader", phase: SHUTDOWN_PHASE.release, run: () => resignLeadership() },
      { name: "heartbeat", phase: SHUTDOWN_PHASE.release, run: () => stopHeartbeat() },
      { name: "bus", phase: SHUTDOWN_PHASE.close, run: () => closeBus() },
      { name: "session", phase: SHUTDOWN_PHASE.close, run: () => closeSession() },
    );
  return tasks;
}

// First stop live streams and new duties, then drain the HTTP server.
export function stopInstance(reason = "stop"): Promise<void> {
  const s = state();
  return (s.shutdown ??= (async () => {
    s.stopping = true;
    s.stoppingSince = Date.now();
    const budget = shutdownBudgetMs();
    s.deadline = Date.now() + budget;
    console.log(`Stopping (${reason}): closing live streams${clusterMode() ? ", leaving the cluster" : ""}`);
    stopDuties();
    const closers = [...s.closers];
    for (const close of closers)
      try {
        close();
      } catch {}
    s.closers.clear();
    await finishShutdown();
  })());
}

// Step 3: the tasks, phase by phase, all within the deadline.
export function finishShutdown(): Promise<void> {
  const s = state();
  if (!s.stopping) {
    s.stopping = true;
    s.stoppingSince = Date.now();
    s.deadline = Date.now() + shutdownBudgetMs();
  }
  return (s.finish ??= (async () => {
    const all = [...builtinTasks(), ...s.tasks.values()];
    const phases = [...new Set(all.map((t) => t.phase))].sort((a, b) => a - b);
    for (const phase of phases) {
      const tasks = all.filter((t) => t.phase === phase);
      // The close phase gets a moment even when the budget is used up.
      const deadline = phase >= SHUTDOWN_PHASE.close ? Math.max(s.deadline, Date.now() + 1000) : s.deadline;
      const results = await Promise.all(
        tasks.map(async (task) => {
          const done = await untilDeadline(
            Promise.resolve()
              .then(() => task.run(deadline))
              .catch((error) => console.error(`Shutdown: ${task.name} failed`, error)),
            deadline,
          );
          return done ? null : task.name;
        }),
      );
      const late = results.filter(Boolean);
      if (late.length) console.warn(`Shutdown: not finished in time: ${late.join(", ")}`);
    }
    console.log(`Stopped after ${Date.now() - (s.stoppingSince ?? Date.now())} ms`);
  })());
}
