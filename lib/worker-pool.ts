// Long CPU work off the request thread (#383 #14): the document exports
// (Markdown/ZIP, EPUB, PDF, Word, Jira, Confluence) and the reading of
// imports run in worker threads, so the one event loop that answers every
// request keeps turning while they work. A space export held it for 15–20 s
// before – every other request of the instance waited. Shorter work of
// busy requests – the search, MCP query_database, opening a database, the
// page graph, unlinked mentions – goes to a thread only when one is free
// (offThread ifFree, wave 3).
//
// A small pool per process (cluster instances and the single container
// alike): FLOWPLAN_WORKERS threads (default: the cores the process may use
// minus one, at least one; 0 = none, everything runs on the request thread
// as before). Threads start on first use and end after IDLE_MS without
// work. Each runs one job at a time; further jobs wait in a bounded queue
// (QUEUE_PER_WORKER per thread), beyond it the request is answered with 503.
// One account may have at most MAX_PER_OWNER jobs running or waiting
// (#504, `owner`): beyond it 429, so that nobody fills the queue for the
// whole instance. A waiting job whose request was aborted (`signal`)
// leaves the queue; an export that runs already ends with its thread, so
// that a closed tab does not hold a thread and one of the person's places.
//
// A worker thread reads the database on a connection of its own
// (lib/db-driver/context.ts readerThread: SQLite read-only as a WAL reader,
// PostgreSQL read-only transactions) and writes nothing; audit entries come
// back with the result and are written here (lib/db.ts collectingAudits).
// Work inside a transaction of the caller stays on this thread (a worker
// would not see its uncommitted writes), as does everything when no worker
// starts (a missing file in an unusual build).
//
// Errors keep their kind: an HttpError comes back as an HttpError with its
// status, a ZodError as a ZodError, anything else as an Error (500) – as if
// the work had run here. A job over its time ends its thread and fails like
// any other error. On SIGTERM (lib/cluster/runtime.ts) waiting jobs are
// refused with 503, running ones get until the shutdown deadline.
import { SHARE_ENV, Worker, isMainThread, type WorkerOptions } from "node:worker_threads";
import { AsyncResource } from "node:async_hooks";
import { availableParallelism } from "node:os";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { HttpError, type UpstreamMark } from "./auth";
import { contentLocale } from "./content-locale";
import { currentTx } from "./db-driver/context";
import type { AuditEntry } from "./db";
import type { WorkerJobName } from "./worker-jobs";
import { measureNative } from "./native-memory";

const IDLE_MS = 60_000;
export const QUEUE_PER_WORKER = 16;
const MAX_WORKERS = 32;
// Exports of large spaces take minutes on slow machines; the limit only
// ends work that hangs.
export const DEFAULT_JOB_MS = 15 * 60_000;
export const MAX_PER_OWNER = 2;
export const OWNER_BUSY_MESSAGE = "Bei dir laufen schon mehrere Exporte oder Importe. Bitte warte, bis einer fertig ist.";
export const ABORTED_MESSAGE = "Abgebrochen.";
export const BUSY_MESSAGE = "Der Server ist gerade ausgelastet. Bitte versuche es gleich noch einmal.";
export const TIMEOUT_MESSAGE = "Zeitüberschreitung bei der Hintergrundarbeit.";
export const STOPPING_MESSAGE = "Der Server wird gerade neu gestartet. Bitte versuche es gleich noch einmal.";
// A job that needed more memory than its thread may have (Node ends the
// thread: ERR_WORKER_OUT_OF_MEMORY): a clear refusal (413), not an error of
// the server – the work is too large, the thread pool carries on.
export const MEMORY_MESSAGE = "Für diese Arbeit reicht der Arbeitsspeicher des Servers nicht. Bitte wähle weniger auf einmal aus.";
export const outOfMemory = (error: unknown) => error instanceof HttpError && error.status === 413 && error.message === MEMORY_MESSAGE;

// How many worker threads (FLOWPLAN_WORKERS; unset or invalid: cores − 1).
export function workerCount(env: Record<string, string | undefined> = process.env, cores = availableParallelism()) {
  const raw = env.FLOWPLAN_WORKERS?.trim();
  if (raw && /^\d+$/.test(raw)) return Math.min(MAX_WORKERS, Number(raw));
  return Math.min(MAX_WORKERS, Math.max(1, cores - 1));
}

export type SerializedError =
  // `upstream`: a failing third-party service (#514, lib/auth.ts).
  | { kind: "http"; status: number; message: string; upstream?: UpstreamMark }
  | { kind: "zod"; issues: unknown[] }
  | { kind: "error"; message: string; stack?: string }
  // The job tried to write (SQLite's read-only connection, PostgreSQL's
  // read-only transaction): it runs again on the request thread.
  | { kind: "write"; message: string };
const READ_ONLY_WRITE = /attempt to write a readonly database|read-only transaction/i;
export function serializeError(error: unknown): SerializedError {
  if (error instanceof Error && (READ_ONLY_WRITE.test(error.message) || (error as { code?: string }).code === "25006")) return { kind: "write", message: error.message };
  if (error instanceof HttpError) return { kind: "http", status: error.status, message: error.message, ...(error.upstream ? { upstream: error.upstream } : {}) };
  if (error instanceof z.ZodError) return { kind: "zod", issues: JSON.parse(JSON.stringify(error.issues)) };
  const e = error instanceof Error ? error : new Error(String(error));
  return { kind: "error", message: e.message, stack: e.stack };
}
export function reviveError(error: SerializedError): Error {
  if (error.kind === "http") return new HttpError(error.status, error.message, error.upstream);
  if (error.kind === "zod") return new z.ZodError(error.issues as z.core.$ZodIssue[]);
  const revived = new Error(error.message);
  if (error.kind === "error" && error.stack) revived.stack = error.stack;
  return revived;
}
// Buffers cross the thread as Uint8Arrays: back to Buffers (also in plain
// objects, arrays and maps of the result).
export function revive(value: unknown, depth = 0): unknown {
  if (value instanceof Uint8Array) return Buffer.isBuffer(value) ? value : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (depth > 6 || !value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = revive(value[i], depth + 1);
    return value;
  }
  if (value instanceof Map) {
    for (const [key, item] of value) value.set(key, revive(item, depth + 1));
    return value;
  }
  if (Object.getPrototypeOf(value) === Object.prototype)
    for (const key of Object.keys(value)) (value as Record<string, unknown>)[key] = revive((value as Record<string, unknown>)[key], depth + 1);
  return value;
}
// Large byte arrays that own their memory move instead of being copied.
export function transferables(value: unknown, into: ArrayBuffer[] = [], depth = 0): ArrayBuffer[] {
  if (value instanceof Uint8Array) {
    if (value.byteLength >= 64 * 1024 && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength && value.buffer instanceof ArrayBuffer && !into.includes(value.buffer))
      into.push(value.buffer);
    return into;
  }
  if (depth > 6 || !value || typeof value !== "object") return into;
  const items = Array.isArray(value) ? value : value instanceof Map ? [...value.values()] : Object.getPrototypeOf(value) === Object.prototype ? Object.values(value) : [];
  for (const item of items) transferables(item, into, depth + 1);
  return into;
}

export type JobMessage = { id: number; name: WorkerJobName; args: unknown[]; locale: string };
// `unkept`: databases whose record previews the job made without being able
// to keep them (lib/record-previews.ts).
export type ResultMessage = { id: number; value: unknown; audits: AuditEntry[]; unkept?: string[] } | { id: number; error: SerializedError } | { id: number; step: [done: number, total: number] } | { ready: true };

type Job = {
  id: number;
  name: WorkerJobName;
  args: unknown[];
  locale: string;
  timeoutMs: number;
  resolve: (value: unknown) => void;
  // An error of the thread as it came: the module that gave the job makes it
  // one of its own. Next.js puts this module into several bundles, each with
  // an HttpError of its own, and the one that started the thread may be
  // another (a job of the background work): the route would not know the
  // error and answer 500.
  reject: (error: Error | SerializedError) => void;
  here: () => Promise<unknown>;
  quiet?: boolean;
  // Whose job it is (#504): counted against MAX_PER_OWNER.
  owner?: string;
  // How far an export is, for the background job it belongs to (lib/export-steps.ts).
  step?: (done: number, total: number) => void;
};
type Slot = { worker: Worker; job: Job | null; ready: boolean; timer: ReturnType<typeof setTimeout> | null; idle: ReturnType<typeof setTimeout> | null };
type Pool = {
  slots: Set<Slot>;
  queue: Job[];
  next: number;
  broken: boolean;
  stopping: boolean;
  shutdownHooked: boolean;
  // Tests: a stand-in for the worker script, and counters.
  script?: URL | string;
  // Tests: the threads' memory limits (Node's resourceLimits).
  resourceLimits?: WorkerOptions["resourceLimits"];
  started: number;
  completed: number;
};
const holder = globalThis as { flowplanWorkerPool?: Pool };
const pool = (): Pool => (holder.flowplanWorkerPool ??= { slots: new Set(), queue: [], next: 1, broken: false, stopping: false, shutdownHooked: false, started: 0, completed: 0 });

function spawn(p: Pool): Slot | null {
  if (p.broken) return null;
  let worker: Worker;
  try {
    // The process's environment, live (tests and the administration change it).
    const options: WorkerOptions = { env: SHARE_ENV, workerData: { flowplanDbReader: true }, name: "flowplan-worker", ...(p.resourceLimits ? { resourceLimits: p.resourceLimits } : {}) };
    // Turbopack bundles the entry (and what it imports) as a worker chunk
    // of its own – it needs the literal `new Worker(new URL(…))`; under tsx
    // (tests, scripts) the TypeScript file runs as it is.
    worker = p.script ? new Worker(p.script, options) : new Worker(new URL("./workers/job-worker.ts", import.meta.url), options);
  } catch (error) {
    console.error("Worker threads unavailable, running jobs on the request thread:", (error as Error)?.message);
    p.broken = true;
    return null;
  }
  p.started++;
  const slot: Slot = { worker, job: null, ready: false, timer: null, idle: null };
  p.slots.add(slot);
  hookShutdown(p);
  worker.on("message", (message: ResultMessage) => {
    if ("ready" in message) {
      slot.ready = true;
      return;
    }
    const job = slot.job;
    if (!job || job.id !== message.id) return;
    if ("step" in message) return job.step?.(...message.step);
    finish(p, slot);
    if ("error" in message && message.error.kind === "write") {
      // Some path of the job writes after all: done here, as before the
      // workers, and named in the log so that it can be fixed – unless
      // the job expects it now and then (ifFree: an index brought up to
      // date while it is searched).
      if (!job.quiet) console.warn(`Worker job ${job.name} tried to write (${message.error.message}); it ran on the request thread instead.`);
      job.here().then(job.resolve, job.reject);
    } else if ("error" in message) job.reject(message.error);
    else
      void (async () => {
        const { writeAudits } = await import("./db");
        await writeAudits(message.audits);
        if (message.unkept?.length) (await import("./record-previews")).keepRecordPreviews(message.unkept);
        return revive(message.value);
      })().then(job.resolve, job.reject);
    pump(p);
  });
  worker.on("error", (error) => {
    const job = slot.job;
    p.slots.delete(slot);
    slot.job = null;
    if (slot.timer) clearTimeout(slot.timer);
    // A thread that fails before it could load (a build without its
    // chunk): no further threads, this job and the rest run here.
    if (!slot.ready) {
      if (!p.broken) console.error("Worker thread failed to start, running jobs on the request thread:", (error as Error)?.message);
      p.broken = true;
      if (job) job.here().then(job.resolve, job.reject);
      for (const waiting of p.queue.splice(0)) waiting.here().then(waiting.resolve, waiting.reject);
      return;
    }
    if ((error as { code?: string })?.code === "ERR_WORKER_OUT_OF_MEMORY") {
      // Not again on the request thread: it would run out of memory there
      // and take the whole process with it.
      console.warn(`Worker job ${job?.name ?? "(none)"} ran out of memory; the thread was ended.`);
      job?.reject({ kind: "http", status: 413, message: MEMORY_MESSAGE });
    }
    // A request's short work (ifFree) runs here instead, as without workers.
    else if (job?.quiet) job.here().then(job.resolve, job.reject);
    else job?.reject(error instanceof Error ? error : new Error(String(error)));
    pump(p);
  });
  worker.on("exit", () => {
    const job = slot.job;
    p.slots.delete(slot);
    slot.job = null;
    if (slot.timer) clearTimeout(slot.timer);
    if (slot.idle) clearTimeout(slot.idle);
    if (job?.quiet) job.here().then(job.resolve, job.reject);
    else job?.reject(new Error("Der Worker-Thread wurde beendet."));
    pump(p);
  });
  return slot;
}

function finish(p: Pool, slot: Slot) {
  if (slot.timer) clearTimeout(slot.timer);
  slot.timer = null;
  slot.job = null;
  p.completed++;
  park(p, slot);
}
// A thread without a job: it does not keep the process alive and ends
// after IDLE_MS.
function park(p: Pool, slot: Slot) {
  slot.worker.unref();
  if (slot.idle) clearTimeout(slot.idle);
  slot.idle = setTimeout(() => {
    if (slot.job) return;
    p.slots.delete(slot);
    void slot.worker.terminate().catch(() => {});
  }, IDLE_MS);
  slot.idle.unref?.();
}

function start(p: Pool, slot: Slot, job: Job) {
  if (slot.idle) clearTimeout(slot.idle);
  slot.idle = null;
  slot.job = job;
  // A running job keeps the process alive (scripts, tests); an idle thread does not.
  slot.worker.ref();
  slot.timer = setTimeout(() => {
    if (slot.job === job) cut(p, slot, new Error(TIMEOUT_MESSAGE));
  }, job.timeoutMs);
  slot.timer.unref?.();
  const message: JobMessage = { id: job.id, name: job.name, args: job.args, locale: job.locale };
  try {
    slot.worker.postMessage(message);
  } catch (error) {
    // Arguments that cannot be cloned: a programming error, reported as one.
    if (slot.timer) clearTimeout(slot.timer);
    slot.job = null;
    job.reject(error instanceof Error ? error : new Error(String(error)));
    finish(p, slot);
  }
}

// Ends a running job together with its thread; the next one gets a new one.
function cut(p: Pool, slot: Slot, error: Error) {
  const job = slot.job;
  slot.job = null;
  p.slots.delete(slot);
  if (slot.timer) clearTimeout(slot.timer);
  job?.reject(error);
  void slot.worker.terminate().catch(() => {});
  pump(p);
}
// Work that only reads and leaves nothing behind: ended with its thread
// when the request is gone. Everything else finishes.
const CUT_WHEN_ABORTED = /^export\./;

// Gives waiting jobs to free threads, starting threads up to the limit.
function pump(p: Pool) {
  if (p.stopping) return;
  const limit = workerCount();
  while (p.queue.length) {
    let free: Slot | null = null;
    for (const slot of p.slots)
      if (!slot.job) {
        free = slot;
        break;
      }
    if (!free && p.slots.size < limit) free = spawn(p);
    if (!free) {
      if (p.broken) for (const job of p.queue.splice(0)) job.here().then(job.resolve, job.reject);
      return;
    }
    start(p, free, p.queue.shift()!);
  }
}

// Runs a job of lib/worker-jobs.ts in a worker thread; `here` is the same
// work on this thread (no workers, inside the caller's transaction, or
// already in a worker). Arguments and results must be structured-cloneable.
//
// `ifFree` (#383 wave 3): work of a request that takes some milliseconds
// (the search) – worth moving only when it does not wait for it. It goes
// to a thread that has started and is free right now; otherwise it runs
// here at once, and while this thread is busy (loopBusy) a thread is
// started for the next time. No request waits for a thread to start or
// behind a long export.
//
// `owner` (#504): the account the job works for (its id). It may have at
// most MAX_PER_OWNER jobs running or waiting, beyond that 429. Work of the
// instance itself (scheduled exports) has none and is not counted.
// `signal`: the request's abort signal – a waiting job whose request was
// aborted leaves the queue, a running export is ended (CUT_WHEN_ABORTED;
// other jobs finish).
export type PoolJobOptions = { owner?: string; signal?: AbortSignal };
export function offThread<T>(
  name: WorkerJobName,
  args: unknown[],
  here: () => Promise<T>,
  options: { timeoutMs?: number; ifFree?: boolean } & PoolJobOptions = {},
): Promise<T> {
  // Long jobs: the process's native memory before and after (#1054,
  // lib/native-memory.ts); the short ones of busy requests (ifFree) not.
  if (!options.ifFree && isMainThread) return measureNative(`thread.${name}`, () => poolJob(name, args, here, options));
  return poolJob(name, args, here, options);
}
function poolJob<T>(
  name: WorkerJobName,
  args: unknown[],
  here: () => Promise<T>,
  options: { timeoutMs?: number; ifFree?: boolean } & PoolJobOptions,
): Promise<T> {
  const p = pool();
  if (!isMainThread || p.broken || currentTx() || workerCount() === 0) return here();
  if (p.stopping) return options.ifFree ? here() : Promise.reject(new HttpError(503, STOPPING_MESSAGE));
  const limit = workerCount();
  const job = (resolve: (value: T) => void, reject: (error: Error) => void): Job => ({
    id: p.next++,
    name,
    args,
    locale: contentLocale(),
    timeoutMs: options.timeoutMs ?? DEFAULT_JOB_MS,
    resolve: resolve as (value: unknown) => void,
    reject: (error) => reject(error instanceof Error ? error : reviveError(error)),
    here: here as () => Promise<unknown>,
    quiet: options.ifFree,
    owner: options.owner,
    // In the caller's context, where its job is known.
    step: CUT_WHEN_ABORTED.test(name) ? AsyncResource.bind((done: number, total: number) => void import("./export-steps").then((m) => m.exportStep(done, total)).catch(() => {})) : undefined,
  });
  if (options.ifFree) {
    const free = p.queue.length ? undefined : [...p.slots].find((slot) => slot.ready && !slot.job);
    if (!free) {
      // One thread starting at a time, only up to the limit.
      if (p.slots.size < limit && ![...p.slots].some((slot) => !slot.ready) && loopBusy()) {
        const slot = spawn(p);
        if (slot) park(p, slot);
      }
      return here();
    }
    return new Promise<T>((resolve, reject) => start(p, free, job(resolve, reject)));
  }
  const { owner, signal } = options;
  if (signal?.aborted) return Promise.reject(new HttpError(499, ABORTED_MESSAGE));
  if (owner && ownerJobs(p, owner) >= MAX_PER_OWNER) return Promise.reject(new HttpError(429, OWNER_BUSY_MESSAGE));
  const busy = [...p.slots].filter((slot) => slot.job).length;
  if (busy >= limit && p.queue.length >= limit * QUEUE_PER_WORKER) return Promise.reject(new HttpError(503, BUSY_MESSAGE));
  return new Promise<T>((resolve, reject) => {
    const settled = <V>(fn: (value: V) => void) => (value: V) => {
      signal?.removeEventListener("abort", abort);
      fn(value);
    };
    const queued = job(settled(resolve), settled(reject));
    function abort() {
      const at = p.queue.indexOf(queued);
      if (at >= 0) {
        p.queue.splice(at, 1);
        return queued.reject(new HttpError(499, ABORTED_MESSAGE));
      }
      const slot = [...p.slots].find((one) => one.job === queued);
      if (slot && CUT_WHEN_ABORTED.test(name)) cut(p, slot, new HttpError(499, ABORTED_MESSAGE));
    }
    signal?.addEventListener("abort", abort, { once: true });
    p.queue.push(queued);
    pump(p);
  });
}
// The jobs of one account, running or waiting.
function ownerJobs(p: Pool, owner: string) {
  let count = 0;
  for (const slot of p.slots) if (slot.job?.owner === owner) count++;
  for (const job of p.queue) if (job.owner === owner) count++;
  return count;
}

// Work of the instance itself (the scheduled Markdown export) that found the
// pool full (503 BUSY_MESSAGE): tried again after a pause, a few times,
// instead of failing until the next schedule (#504).
export async function retryWhenBusy<T>(work: () => Promise<T>, { attempts = 5, delayMs = 30_000 }: { attempts?: number; delayMs?: number } = {}): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const busy = error instanceof HttpError && error.status === 503 && error.message === BUSY_MESSAGE;
      if (!busy || attempt >= attempts || pool().stopping) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}

// Whether the request thread was busy lately: its event loop utilisation
// over the last second or more at BUSY_LOOP or above.
const BUSY_LOOP = 0.3;
const loop = { at: 0, last: performance.eventLoopUtilization(), busy: false };
export function loopBusy(now = performance.now()) {
  if (now - loop.at >= 1000) {
    const current = performance.eventLoopUtilization();
    loop.busy = performance.eventLoopUtilization(current, loop.last).utilization >= BUSY_LOOP;
    loop.last = current;
    loop.at = now;
  }
  return loop.busy;
}
// Tests: count the loop as busy (or not) until the next second.
export function markLoopBusy(busy: boolean) {
  loop.busy = busy;
  loop.at = performance.now();
}

// Ends the pool: waiting jobs are refused, running ones may finish until
// `deadline` (epoch ms), then every thread is ended.
export async function stopWorkers(deadline = Date.now()) {
  const p = pool();
  p.stopping = true;
  for (const job of p.queue.splice(0)) job.reject({ kind: "http", status: 503, message: STOPPING_MESSAGE });
  while ([...p.slots].some((slot) => slot.job) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  await Promise.all(
    [...p.slots].map(async (slot) => {
      p.slots.delete(slot);
      if (slot.idle) clearTimeout(slot.idle);
      await slot.worker.terminate().catch(() => {});
    }),
  );
}

// Ends the threads and lets the next jobs start new ones: each holds a
// connection to the database file that was there when it started
// (lib/db.ts reopenDatabase). A request's short work (ifFree) that runs
// meanwhile is done on the request thread instead.
export async function renewWorkers() {
  const p = pool();
  const slots = [...p.slots];
  for (const slot of slots) p.slots.delete(slot);
  await Promise.all(slots.map((slot) => slot.worker.terminate().catch(() => {})));
}

function hookShutdown(p: Pool) {
  if (p.shutdownHooked) return;
  p.shutdownHooked = true;
  void import("./cluster/runtime")
    .then(({ onShutdownTask, SHUTDOWN_PHASE }) => onShutdownTask("workers", SHUTDOWN_PHASE.work, (deadline) => stopWorkers(deadline)))
    .catch(() => {});
}

// The pool's state (tests, the system view).
export function workerPoolState() {
  const p = pool();
  return {
    size: workerCount(),
    threads: p.slots.size,
    busy: [...p.slots].filter((slot) => slot.job).length,
    queued: p.queue.length,
    started: p.started,
    completed: p.completed,
    broken: p.broken,
    stopping: p.stopping,
  };
}
// The V8 heaps of the worker threads (the server metrics, once a minute):
// part of the process's RSS but not of process.memoryUsage().heapTotal.
// Threads that do not answer within `timeoutMs` are left out.
export async function workerHeaps(timeoutMs = 500): Promise<{ threads: number; used: number; total: number }> {
  const slots = [...pool().slots];
  const out = { threads: 0, used: 0, total: 0 };
  if (!slots.length) return out;
  const late = () =>
    new Promise<null>((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs) as unknown as { unref?: () => void };
      timer.unref?.();
    });
  const stats = await Promise.all(
    slots.map((slot) => (typeof slot.worker.getHeapStatistics === "function" ? Promise.race([slot.worker.getHeapStatistics().catch(() => null), late()]) : null)),
  );
  for (const s of stats) {
    if (!s) continue;
    out.threads++;
    out.used += s.used_heap_size;
    out.total += s.total_heap_size;
  }
  return out;
}
// Tests: a fresh pool (after stopWorkers), optionally with another script
// and with memory limits for its threads.
export async function resetWorkerPool(script?: URL | string, resourceLimits?: WorkerOptions["resourceLimits"]) {
  await stopWorkers();
  holder.flowplanWorkerPool = { slots: new Set(), queue: [], next: 1, broken: false, stopping: false, shutdownHooked: false, started: 0, completed: 0, script, resourceLimits };
}
