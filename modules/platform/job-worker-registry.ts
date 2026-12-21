// The worker threads of modules/platform/worker-pool.ts run
// modules/api/workers/job-worker.ts, which loads the job list
// (modules/api/worker-jobs.ts) and with it the features, so platform does
// not name either: modules/api/job-worker-start.ts registers here how a
// thread starts when it loads – the `new Worker(new URL(…))` the bundler
// needs as a literal stays with the entry it names. Every entry point that
// sends jobs loads it first (docs/architecture/modules.md, "Worker jobs"); a
// job sent without it fails with this error instead of running elsewhere.
// On globalThis because bundles may hold this module more than once.
import type { Worker, WorkerOptions } from "node:worker_threads";

// The jobs by name: filled in by modules/api/worker-jobs.ts (declaration
// merging), so the names stay checked where offThread() is called.
export interface WorkerJobs {}
export type WorkerJobName = keyof WorkerJobs & string;

// The options the pool starts a thread with, every key named: the api file
// passes them on key by key (the bundler needs them readable there).
// resourceLimits: the threads' memory limits, set by tests only.
export type JobWorkerOptions = Required<Pick<WorkerOptions, "env" | "workerData" | "name">> & Pick<WorkerOptions, "resourceLimits">;
export type StartJobWorker = (options: JobWorkerOptions) => Worker;

const holder: typeof globalThis & { flowplanJobWorker?: StartJobWorker } = globalThis;

export function registerJobWorker(start: StartJobWorker): void {
  holder.flowplanJobWorker = start;
}

export function registeredJobWorker(): StartJobWorker {
  const start = holder.flowplanJobWorker;
  if (!start)
    throw new Error(
      'The job worker is not registered: import "@/modules/api/job-worker-start" before jobs are sent to worker threads (it registers the worker entry; docs/architecture/modules.md, "Worker jobs").',
    );
  return start;
}
