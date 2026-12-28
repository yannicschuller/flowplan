// Long-running work a person started – imports (Notion/Confluence/Evernote/
// Obsidian/Google Docs, ZIP, Jira/Trello, Markdown records, Flowplan
// archives), exports (Markdown, archive) and the Git export of a space –
// as small entries with a progress, so the mobile app can show them as a
// Live Activity (modules/mobile/mobile-widgets.ts, kind "jobs"). The work itself runs
// where it always ran (in its request); this only records that it runs –
// except work started with launchJob, which runs after its request answered.
//
// Progress is a share between 0 and 1, or null when the work cannot tell
// (the app then shows an indeterminate bar). Code deep inside a job reports
// with jobProgress() without knowing about jobs: the current job travels
// with the async context. Entries of a previous server process count as
// interrupted; finished ones are kept for a day and then removed.
//
// Everything lives in the database (background_jobs), so in cluster mode
// any instance answers: the job runs on one instance, which marks its row
// alive every 15 s; a job of another process not marked for a minute
// counts as interrupted (its instance stopped or crashed). The same with
// several processes on one host (FLOWPLAN_PROCESSES). Otherwise there is no
// other process: a job of an earlier one is interrupted.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, desc, eq, gte, isNotNull, lt, or, sql } from "drizzle-orm";
import { changes, orm } from "./orm";
import { backgroundJobsTable } from "./db-schema/background-jobs";
import { currentTx, dbContext } from "./db-driver/context";
import { HttpError, type UpstreamMark } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import { enterArea, shiftArea } from "./server-metrics";
import { instanceId } from "./cluster/config";
import { hasPeers } from "./cluster/processes";
import { captureJobError } from "./error-details";
import { errorText } from "./error-message";
import { measureNative } from "./native-memory";

export const jobKinds = ["import", "export", "archive", "git"] as const;
export type JobKind = (typeof jobKinds)[number];

const KEEP_MS = 24 * 3_600_000;
// A process id: jobs of an earlier run of the server cannot finish any more.
// (Not the instance id: FLOWPLAN_INSTANCE_ID may stay the same across a
// restart of the container.)
const BOOT = randomUUID();
// The instance running a job marks it alive this often; a job of another
// process not marked for JOB_ALIVE_LIMIT counts as interrupted.
export const JOB_ALIVE_EVERY = 15_000;
export const JOB_ALIVE_LIMIT = 60_000;
const alive: typeof globalThis & { flowplanJobsAlive?: Map<string, ReturnType<typeof setInterval>> } = globalThis;
const aliveTimers = () => (alive.flowplanJobsAlive ??= new Map());

// Whether a row in state "running" no longer runs anywhere. One of this
// process that is not marked alive any more ended, but its end could not be
// written (#1819): it must not block the next import until a restart.
const isInterrupted = (job: { id: string; status: string; boot: string; updated_at: number | string }, now: number) =>
  job.status === "running" && (job.boot === BOOT ? !aliveTimers().has(job.id) : !hasPeers() || now - Number(job.updated_at) > JOB_ALIVE_LIMIT);

const jobs = backgroundJobsTable;
const current = new AsyncLocalStorage<{ id: string; reported: number; phase?: string; asked?: number }>();

// Cancelling (#1819): a job started with `cancellable` can be stopped while
// it only reads. Its row says so in `error`, which nothing else uses while
// it runs, on any instance: CANCELLABLE, then CANCEL once somebody asked.
// The work looks with jobStopPoint() and, right before its first change,
// jobWrites(): from then on it can no longer be cancelled, so a cancelled
// job never leaves half of its work.
const CANCELLABLE = "cancellable",
  CANCEL = "cancel";
export const JOB_CANCELLED = 499;
const cancelled = () => new HttpError(JOB_CANCELLED, "Der Import wurde abgebrochen.");
export async function cancelJob(user: Pick<Identity, "id">, jobId: string) {
  const asked = await changes(
    orm
      .update(jobs)
      .set({ error: CANCEL })
      .where(and(eq(jobs.id, jobId), eq(jobs.user_id, user.id), eq(jobs.status, "running"), eq(jobs.launched, 1), eq(jobs.error, CANCELLABLE))),
  );
  return asked > 0;
}
const stopAsked = async (jobId: string) => {
  const [row] = await orm.select({ error: jobs.error }).from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.status, "running")));
  return row?.error === CANCEL;
};
// Asks at most once a second.
export async function jobStopPoint() {
  const job = current.getStore();
  if (!job || Date.now() - (job.asked ?? 0) < 1000) return;
  job.asked = Date.now();
  // A question that fails is no reason to end the work.
  if (await stopAsked(job.id).catch(() => false)) throw cancelled();
}
export async function jobWrites() {
  const job = current.getStore();
  if (!job) return;
  if (await changes(orm.update(jobs).set({ error: null }).where(and(eq(jobs.id, job.id), eq(jobs.status, "running"), eq(jobs.error, CANCELLABLE))))) return;
  // Not cancellable, or somebody asked. Here a question that fails ends the
  // work: a cancelled job must not write.
  if (await stopAsked(job.id)) throw cancelled();
}

export async function startJob(user: Pick<Identity, "id">, kind: JobKind, label: string, options: { launched?: boolean; cancellable?: boolean } = {}) {
  const jobId = randomUUID(),
    now = Date.now();
  await orm.insert(jobs).values({
    id: jobId,
    user_id: user.id,
    kind,
    label: label.slice(0, 200),
    progress: null,
    status: "running",
    boot: BOOT,
    started_at: now,
    updated_at: now,
    launched: options.launched ? 1 : 0,
    instance: instanceId(),
    error: options.cancellable ? CANCELLABLE : null,
  });
  const timer = setInterval(
    () => {
      orm
        .update(jobs)
        .set({ updated_at: Date.now() })
        .where(and(eq(jobs.id, jobId), eq(jobs.status, "running")))
        .catch(() => console.error("Failed to refresh background job heartbeat"));
    },
    JOB_ALIVE_EVERY,
  );
  timer.unref?.();
  aliveTimers().set(jobId, timer);
  await sweepBackgroundJobs(now).catch(() => console.error("Failed to sweep background jobs"));
  return jobId;
}

// Rows older than a day go; outcomes past their hour are emptied (they can
// be large: an import's preview). On every start and in the leader's
// sweep (modules/admin/admin-ops.ts).
export async function sweepBackgroundJobs(now = Date.now()) {
  await orm.delete(jobs).where(lt(jobs.updated_at, now - KEEP_MS));
  await orm
    .update(jobs)
    .set({ outcome: null })
    .where(and(isNotNull(jobs.outcome), lt(jobs.expires_at, now)));
}

// `outcome`: what the poll of a launched job answers (see launchJob), as JSON.
export async function finishJob(jobId: string, cause?: unknown, outcome?: string) {
  const now = Date.now();
  try {
    await orm
      .update(jobs)
      .set({
        status: cause === undefined ? "done" : "failed",
        // A failed job keeps the progress it had.
        ...(cause === undefined && { progress: 1 }),
        error: cause === undefined ? null : errorText(cause).slice(0, 300),
        updated_at: now,
        finished_at: now,
        outcome: outcome ?? null,
        expires_at: outcome === undefined ? null : now + OUTCOME_MS,
      })
      .where(and(eq(jobs.id, jobId), eq(jobs.status, "running")));
  } finally {
    clearInterval(aliveTimers().get(jobId));
    aliveTimers().delete(jobId);
  }
}

// What a job is at (an import: "Page 812 of 2000", #594), for the page that
// waits. Kept in `outcome` while the job runs – what its poll answers.
export type JobStep = { phase: "prepare" | "create" | "write"; done: number; total: number };
const jobStepSchema = z.object({ phase: z.enum(["prepare", "create", "write"]), done: z.number().int().min(0), total: z.number().int().min(1) });

// The job's share of work done (0–1), and optionally its step. At most
// every half second (a new phase of the step at once); outside a job it
// does nothing. Inside a transaction
// the report is written apart from it (in it, it would only show once the
// transaction commits): on PostgreSQL on a connection of its own. SQLite's
// one connection belongs to the transaction until it ends – nobody could
// read the report meanwhile, so none is written.
export async function jobProgress(share: number, step?: JobStep) {
  const job = current.getStore();
  if (!job || !Number.isFinite(share)) return;
  const now = Date.now();
  if (now - job.reported < 500 && share < 1 && step?.phase === job.phase) return;
  const tx = currentTx();
  if (tx?.backend === "sqlite") return;
  job.reported = now;
  job.phase = step?.phase;
  const write = async () => {
    await orm
      .update(jobs)
      .set({ progress: Math.max(0, Math.min(1, share)), outcome: step ? JSON.stringify({ step }) : null, updated_at: now })
      .where(and(eq(jobs.id, job.id), eq(jobs.status, "running")));
  };
  if (tx) {
    dbContext.als.exit(write).catch(() => console.error("Failed to record background job progress"));
    return;
  }
  try {
    await write();
  } catch {}
}

// Runs `work` as a job of the person: recorded while it runs, done or
// failed afterwards. The result (or error) of `work` passes through.
// `what`: a fixed code naming the work more closely than its kind (e.g.
// "zip") for the native-memory figures (#1054, modules/platform/native-memory.ts) –
// never the label, which may be a file name.
export async function trackJob<T>(user: Pick<Identity, "id">, kind: JobKind, label: string, job: () => T | Promise<T>, what?: string): Promise<T> {
  const work = () => measureNative(what ? `job.${kind}.${what}` : `job.${kind}`, job);
  let jobId: string | null = null;
  try {
    jobId = await startJob(user, kind, label);
  } catch {}
  if (!jobId) return await work();
  const id = jobId;
  // The request's CPU counts as background job while it runs (modules/platform/server-metrics.ts).
  const area = shiftArea("api", "jobs");
  try {
    const value = await current.run({ id, reported: 0 }, work);
    area();
    await finishJob(id);
    return value;
  } catch (error) {
    area();
    await finishJob(id, error === undefined ? new Error("Job failed") : error);
    throw error;
  }
}

// Work that outlives its request (#163): a large import takes longer than a
// reverse proxy waits for an answer (504). The request only starts it and
// answers with the job's id; the work runs when `schedule` calls it (in a
// route: after the response, HTTP scope after()), and the page asks for
// its progress and outcome (jobOutcome) – on whichever instance its request
// lands. The outcome (the work's result, or the error it threw) is kept in
// the job's row for an hour; a restart ends the work (the job counts as
// interrupted).
const OUTCOME_MS = 3_600_000;
export async function launchJob<T>(
  user: Pick<Identity, "id">,
  kind: JobKind,
  label: string,
  work: () => T | Promise<T>,
  schedule: (task: () => Promise<void>) => void = (task) => {
    setImmediate(task);
  },
  options: { cancellable?: boolean } = {},
) {
  const jobId = await startJob(user, kind, label, { launched: true, ...options });
  schedule(async () => {
    const area = enterArea("jobs");
    try {
      const value = await current.run({ id: jobId, reported: 0 }, () => measureNative(`job.${kind}`, work));
      await finishJob(jobId, undefined, JSON.stringify({ value: value === undefined ? null : value }));
    } catch (error) {
      // After its request: only the error details of the monitoring see it.
      const failure = error === undefined ? new Error("Job failed") : error;
      if (!(failure instanceof HttpError && failure.status === JOB_CANCELLED)) captureJobError(kind, failure);
      await finishJob(jobId, failure, JSON.stringify({ error: storedError(failure) })).catch(() => console.error("Failed to record background job failure"));
    } finally {
      area();
    }
  });
  return jobId;
}

// An error as the job's row keeps it, and back: what the route makes of it
// (app/api/[...path]/handler.ts error()) stays the same – the status and text
// of an HttpError, the messages of invalid input, a 500 for anything else.
type StoredError =
  // `upstream`: a failing third-party service (#514, modules/auth/auth.ts).
  | { kind: "http"; status: number; message: string; upstream?: UpstreamMark }
  | { kind: "input"; issues: { path: (string | number)[]; message: string }[] }
  | { kind: "other"; message: string };
export function storedError(cause: unknown): StoredError {
  if (cause instanceof HttpError) return { kind: "http", status: cause.status, message: cause.message.slice(0, 2000), ...(!!cause.upstream && { upstream: cause.upstream }) };
  if (cause instanceof z.ZodError)
    return {
      kind: "input",
      issues: cause.issues.slice(0, 50).map((i) => ({ path: i.path.filter((p): p is string | number => z.util.getParsedType(p) !== "symbol"), message: i.message.slice(0, 500) })),
    };
  return { kind: "other", message: errorText(cause).slice(0, 2000) };
}
export function restoredError(stored: StoredError | undefined): Error {
  if (stored?.kind === "http") return new HttpError(stored.status, stored.message, stored.upstream);
  if (stored?.kind === "input") return new z.ZodError(stored.issues.map((i) => ({ code: "custom" as const, path: i.path, message: i.message, input: undefined })));
  return new Error(stored?.message || "Job failed");
}

// A job of this kind the person started with launchJob that still runs –
// on any instance of the installation (a job of a stopped instance does
// not count, see isInterrupted).
export async function runningJob(user: Pick<Identity, "id">, kind: JobKind, now = Date.now()) {
  return !!(await blockingJob(user, kind, now));
}
// Which one it is, for whoever has to wait for it (#1819).
export async function blockingJob(user: Pick<Identity, "id">, kind: JobKind, now = Date.now()): Promise<{ job: string; label: string } | null> {
  const rows = await orm
    .select({ id: jobs.id, label: jobs.label, status: jobs.status, boot: jobs.boot, updated_at: jobs.updated_at })
    .from(jobs)
    .where(and(eq(jobs.user_id, user.id), eq(jobs.kind, kind), eq(jobs.status, "running"), eq(jobs.launched, 1)));
  const job = rows.find((row) => !isInterrupted(row, now));
  return job ? { job: job.id, label: job.label } : null;
}
// The state of a launched job of the person: running (with its progress),
// done (with the work's result) or failed (with the error thrown); null when
// it is not theirs or no longer known (its instance stopped, or it ended
// more than an hour ago).
export async function jobOutcome(
  user: Pick<Identity, "id">,
  jobId: string,
  now = Date.now(),
): Promise<{ status: "running"; progress: number | null; step?: JobStep; cancellable?: true; cancelling?: true } | { status: "done"; value: unknown } | { status: "failed"; error: unknown } | null> {
  const read = async () => {
    const found = await orm
      .select({
        id: jobs.id,
        status: sql<"running" | "done" | "failed">`${jobs.status}`,
        progress: jobs.progress,
        error: jobs.error,
        boot: jobs.boot,
        updated_at: jobs.updated_at,
        outcome: jobs.outcome,
        expires_at: jobs.expires_at,
      })
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.user_id, user.id), eq(jobs.launched, 1)))
      .limit(1);
    return found.at(0);
  };
  let row = await read();
  // It may have ended while its row was on the way here (PostgreSQL): the
  // row still says "running", the process no longer marks it. Its outcome
  // is written by then, so a second look tells an end from an interruption.
  if (row && isInterrupted(row, now)) row = await read();
  if (!row) return null;
  if (row.status === "running") {
    if (isInterrupted(row, now)) return null;
    const step = runningStep(row.outcome);
    const cancelState = row.error === CANCELLABLE ? { cancellable: true as const } : row.error === CANCEL ? { cancelling: true as const } : {};
    return { status: "running", progress: row.progress == null ? null : Math.round(row.progress * 100) / 100, ...(!!step && { step }), ...cancelState };
  }
  if (!row.outcome || (row.expires_at !== null && Number(row.expires_at) < now)) return null;
  let parsed: { value?: unknown; error?: StoredError };
  try {
    parsed = JSON.parse(row.outcome);
  } catch {
    return null;
  }
  return row.status === "done" ? { status: "done", value: parsed.value } : { status: "failed", error: restoredError(parsed.error) };
}

// The step a running job reported last (jobProgress), if any.
function runningStep(outcome: string | null): JobStep | null {
  if (!outcome) return null;
  try {
    const parsed = jobStepSchema.safeParse(JSON.parse(outcome).step);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// A download that is produced while it streams: the job ends with the stream.
export async function trackStream<S extends NodeJS.ReadableStream>(user: Pick<Identity, "id">, kind: JobKind, label: string, stream: S): Promise<S> {
  let jobId: string;
  try {
    jobId = await startJob(user, kind, label);
  } catch {
    return stream;
  }
  let ended = false;
  const end = async (cause?: unknown) => {
    if (ended) return;
    ended = true;
    await finishJob(jobId, cause);
  };
  stream.once("end", async () => await end());
  stream.once("error", async (error) => await end(error === undefined ? new Error("Job failed") : error));
  stream.once("close", async () => await end(ended ? undefined : new Error("aborted")));
  return stream;
}

export type JobView = {
  id: string;
  kind: JobKind;
  label: string;
  status: "running" | "done" | "failed" | "interrupted";
  progress: number | null;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
};

// The person's running jobs and those that ended in the last `recentMs`.
export async function personJobs(user: Pick<Identity, "id">, recentMs = 10 * 60_000, now = Date.now()): Promise<JobView[]> {
  const rows = await orm
    .select({
      id: jobs.id,
      kind: sql<JobKind>`${jobs.kind}`,
      label: jobs.label,
      progress: jobs.progress,
      status: sql<"running" | "done" | "failed">`${jobs.status}`,
      error: jobs.error,
      boot: jobs.boot,
      updated_at: jobs.updated_at,
      started_at: jobs.started_at,
      finished_at: jobs.finished_at,
    })
    .from(jobs)
    .where(and(eq(jobs.user_id, user.id), or(eq(jobs.status, "running"), gte(jobs.finished_at, now - recentMs))))
    .orderBy(desc(jobs.started_at))
    .limit(20);
  return rows.map((job) => {
    const interrupted = isInterrupted(job, now);
    return {
      id: job.id,
      kind: job.kind,
      label: job.label,
      status: interrupted ? "interrupted" : job.status,
      progress: job.progress === null ? null : Math.round(job.progress * 100) / 100,
      // While it runs, the column says whether it can be cancelled.
      error: job.status === "running" ? null : job.error,
      startedAt: job.started_at,
      finishedAt: job.finished_at,
    };
  });
}
