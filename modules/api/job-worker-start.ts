// Production loads the packaged worker bundle. The development server
// and test harness run the source through tsx.
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { registerJobWorker } from "@/modules/platform/job-worker-registry";

registerJobWorker(({ env, workerData, name, resourceLimits }) => {
  const dist = process.env.FLOWPLAN_START_DIST;
  if (dist) return new Worker(join(dist, "server", "job-worker.mjs"), { env, workerData, name, resourceLimits });
  return new Worker(new URL("./workers/job-worker.ts", import.meta.url), { env, workerData, name, resourceLimits });
});
