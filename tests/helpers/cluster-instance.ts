// One Flowplan "instance" for tests/cluster.test.ts: a child process with
// FLOWPLAN_CLUSTER=1 on the test's PostgreSQL schema and Redis, driven by
// JSON lines on stdin; it answers and reports on stdout (one JSON per line).
//
//   {"op":"watch","key":"…","client"?:"…"} → {"event":"…"} for each SSE event
//   {"op":"publish","key":"…","update":"…"}
//   {"op":"allow","key":"…","max":n,"window":ms} → {"allowed":bool}
//   {"op":"instances"}                    → {"instances":[…]}
//   {"op":"duty","name":"…","ms":n}        → {"dutyStarted":name} once it runs, then {"ran":bool}
//   {"op":"term"}                         → {"term":n|null}
//   {"op":"stop"}                         → graceful stop, then exit
// Leadership changes come as {"leader":bool}; {"started":true} once its code is
// loaded and it takes part in the election.
import { z } from "zod";
import type { JsonValue } from "../../modules/shared/json-value";
import { createInterface } from "node:readline";

process.env.FLOWPLAN_CLUSTER = "1";
const { startBus } = await import("../../modules/platform/cluster/bus");
const { leaderDuty, leaderTerm, onLeadership, startLeaderElection } = await import("../../modules/platform/cluster/leader");
const { startHeartbeat, liveInstances } = await import("../../modules/platform/cluster/instances");
const { stopInstance } = await import("../../modules/platform/cluster/runtime");
const { publishDocumentUpdate, watchDocument } = await import("../../modules/document-model/document-live");
const { allow, settleLimits } = await import("../../modules/platform/action-limits");
const { instanceId } = await import("../../modules/platform/cluster/config");
// Registers the data steps the database's opening runs (modules/platform/data-steps-registry.ts).
await import("../../modules/api/data-steps");
// Registers how worker threads start (modules/platform/job-worker-registry.ts).
await import("../../modules/api/job-worker-start");

type Reply = {
  ok?: boolean;
  allowed?: boolean;
  ran?: boolean;
  term?: number | null;
  instances?: { id: string; leader: boolean }[];
  self?: string;
  stopped?: boolean;
  error?: string;
};

const say = (message: JsonValue) => process.stdout.write(`${JSON.stringify(message)}\n`);
onLeadership((leader) => say({ leader }));
await startBus();
startLeaderElection();
startHeartbeat();
say({ started: true });
// Keeps the process alive (the cluster connections are unref'd).
const alive = setInterval(() => {}, 1000);

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const command = z.looseObject({ op: z.string(), key: z.string().optional(), client: z.string().optional(), update: z.string().optional(), max: z.number().optional(), window: z.number().optional(), id: z.number().optional(), name: z.string().optional(), ms: z.number().optional() }).parse(JSON.parse(line));
  const reply = (data: Reply) => say({ id: command.id, ...data });
  try {
    switch (command.op) {
      case "watch":
        watchDocument(command.key!, command.client || "test-client", (event) => say({ event: event.trim() }));
        reply({ ok: true });
        break;
      case "publish":
        publishDocumentUpdate(command.key!, command.update!, "someone-else");
        reply({ ok: true });
        break;
      case "allow": {
        const allowed = allow(command.key!, command.max!, command.window!);
        await settleLimits();
        reply({ allowed });
        break;
      }
      case "duty": {
        // Not awaited: other commands go on while the round runs.
        leaderDuty(command.name!, async () => {
          say({ dutyStarted: command.name });
          await new Promise((r) => setTimeout(r, command.ms ?? 0));
          return true;
        }).then((ran) => reply({ ran: ran === true })).catch((error) => {
          throw error;
        });
        break;
      }
      case "term":
        reply({ term: leaderTerm() });
        break;
      case "instances":
        reply({ instances: (await liveInstances()).map((i) => ({ id: i.id, leader: i.leader })), self: instanceId() });
        break;
      case "stop":
        await stopInstance("test");
        reply({ stopped: true });
        clearInterval(alive);
        process.exit(0);
    }
  } catch (error) {
    reply({ error: String(z.instanceof(Error).parse(error).message || error) });
  }
}
