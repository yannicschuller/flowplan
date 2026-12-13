// One Flowplan instance for tests/workflows-cluster.test.ts: a child
// process in cluster mode on the test's PostgreSQL schema and Redis that
// runs the workflow queue (unless WF_NO_WORKER=1), driven by JSON lines on
// stdin:
//   {"op":"run","pageId":"…","userId":"…","inputs":{…}} → starts a manual run here
//   {"op":"tick","now":ms}                             → one schedule tick
//   {"op":"stop"}                                      → graceful stop
import type { z } from "zod";
import assert from "node:assert/strict";
import type { User } from "../../modules/shared/types";
import { createInterface } from "node:readline";

process.env.FLOWPLAN_CLUSTER = "1";
const { startBus } = await import("../../modules/platform/cluster/bus");
const { startLeaderElection } = await import("../../modules/platform/cluster/leader");
const { startHeartbeat } = await import("../../modules/platform/cluster/instances");
const { stopInstance } = await import("../../modules/platform/cluster/runtime");
const { startWorkflowWorker, stopWorkflowWorker } = await import("../../modules/workflows/queue");
const { processWorkflowSchedules } = await import("../../modules/workflows/schedules");
const { command } = await import("../../modules/api/api");
const { one } = await import("../../modules/platform/db");
// Registers the data steps the database's opening runs (modules/platform/data-steps-registry.ts).
await import("../../modules/api/data-steps");
// Registers how worker threads start (modules/platform/job-worker-registry.ts).
await import("../../modules/api/job-worker-start");

export type InstanceRequest =
  | { op: "run"; pageId: string; userId: string; inputs?: Record<string, z.JSONType> }
  | { op: "tick"; now: number }
  | { op: "stop" };
export type InstanceMessage = { id?: number; ready?: boolean; ok?: boolean; emitted?: number; stopped?: boolean; error?: string };
const say = (message: InstanceMessage) => process.stdout.write(`${JSON.stringify(message)}\n`);
await startBus();
startLeaderElection();
startHeartbeat();
if (process.env.WF_NO_WORKER !== "1") startWorkflowWorker();
const alive = setInterval(() => {}, 1000);
say({ ready: true });

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const c: InstanceRequest & { id?: number } = JSON.parse(line);
  const reply = (data: InstanceMessage) => say({ id: c.id, ...data });
  try {
    if (c.op === "run") {
      const user = (await one<User>("SELECT * FROM users WHERE id=?", String(c.userId)))!;
      const result = await command({ ...user, groups: [], isAdmin: false }, { action: "workflow.run", pageId: c.pageId, inputs: c.inputs || {} });
      assert.ok(result instanceof Object);
      say({ id: c.id, ...result });
    } else if (c.op === "tick") reply({ emitted: await processWorkflowSchedules(c.now) });
    else if (c.op === "stop") {
      await stopWorkflowWorker();
      await stopInstance("test");
      reply({ stopped: true });
      clearInterval(alive);
      process.exit(0);
    }
  } catch (error) {
    reply({ error: String((error instanceof Object && "message" in error && error.message) || error) });
  }
}
