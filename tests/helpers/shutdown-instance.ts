// Start drains HTTP first, then runs bounded shutdown tasks.
//   TASK_MS: how long the shutdown task takes ("never": it does not end)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR ??= mkdtempSync(join(tmpdir(), "flowplan-shutdown-"));
const say = (line: string) => process.stdout.write(`${line}\n`);

const { startInstance, onShutdownTask, SHUTDOWN_PHASE } = await import("../../modules/platform/cluster/runtime");
const { leaderDuty } = await import("../../modules/platform/cluster/leader");
await startInstance({
  async drainServer() {
    say("http: closing the server");
    await new Promise((resolve) => setTimeout(resolve, 100));
    say("http: drained");
  },
});
const ms = process.env.TASK_MS || "300";
onShutdownTask("probe", SHUTDOWN_PHASE.files, async () => {
  say("task: started");
  if (ms === "never") await new Promise(() => {});
  await new Promise((r) => setTimeout(r, Number(ms)));
  say("task: done");
});
// A leader round running at the signal finishes first.
leaderDuty("probe-round", async () => {
  say("round: started");
  await new Promise((r) => setTimeout(r, 400));
  say("round: done");
}).catch((error) => {
  throw error;
});
// The process stays alive like a server.
setInterval(() => {}, 1000);
say("ready");
