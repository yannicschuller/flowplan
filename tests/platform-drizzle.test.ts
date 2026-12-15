// Platform's small stores on the query builder (modules/platform/orm.ts):
// the replay guard, the cache versions, the activity log of the async
// database, the operations counters and the background jobs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-platform-drizzle-"));
const { all, one, run } = await import("../modules/platform/db");
const { claimOnce } = await import("../modules/platform/replay-guard");
const { cacheVersion } = await import("../modules/platform/cache-versions");
const { auditAsync } = await import("../modules/platform/audit");
const { noteWorkerRun } = await import("../modules/platform/worker-run-notes");
const { startJob, finishJob, jobOutcome, jobProgress, personJobs, runningJob, sweepBackgroundJobs, launchJob } = await import("../modules/platform/background-jobs");
for (const uid of ["u-jobs", "u-step"]) await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, uid, `${uid}@example.test`);

test("claimOnce: new, then same or other within the time, new again after it", async () => {
  const now = 1_000_000;
  assert.equal(await claimOnce("k1", "a", 1000, now), "new");
  assert.equal(await claimOnce("k1", "a", 1000, now + 10), "same");
  assert.equal(await claimOnce("k1", "b", 1000, now + 20), "other");
  // Expired at exactly `expires` (expires<=now).
  assert.equal(await claimOnce("k1", "b", 1000, now + 1000), "new");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM replay_guard WHERE key='k1'"))?.n, 1);
});

test("cacheVersion: a name without a row counts as 0, a row gives its version", async () => {
  assert.match(await cacheVersion("platform-drizzle-none"), /:0$/);
  await run("INSERT INTO cache_versions(name,version) VALUES('platform-drizzle-some',42)");
  assert.match(await cacheVersion("platform-drizzle-some"), /:42$/);
});

test("auditAsync writes the entry with its creation time", async () => {
  await auditAsync("actor-1", "test.action", "res-1", "detail");
  const row = await one<{ actor_id: string; action: string; resource_id: string; detail: string; created_at: string | null }>(
    "SELECT actor_id,action,resource_id,detail,created_at FROM audit WHERE action='test.action'",
  );
  assert.equal(row?.actor_id, "actor-1");
  assert.equal(row?.resource_id, "res-1");
  assert.equal(row?.detail, "detail");
  assert.ok(row?.created_at);
});

test("noteWorkerRun keeps the last error until a later run succeeds", async () => {
  await noteWorkerRun("w-drizzle", new Error("boom"), 1000);
  let row = await one<{ last_run: number; last_error: string | null; error_at: number | null }>("SELECT last_run,last_error,error_at FROM ops_workers WHERE name='w-drizzle'");
  assert.deepEqual({ ...row, last_run: Number(row?.last_run), error_at: Number(row?.error_at) }, { last_run: 1000, last_error: "boom", error_at: 1000 });
  await noteWorkerRun("w-drizzle", undefined, 70_000);
  row = await one("SELECT last_run,last_error,error_at FROM ops_workers WHERE name='w-drizzle'");
  assert.deepEqual({ ...row, last_run: Number(row?.last_run) }, { last_run: 70_000, last_error: null, error_at: null });
});

test("background jobs: progress, outcome, the person's list and the sweep", async () => {
  const user = { id: "u-jobs" };
  const id = await startJob(user, "import", "x".repeat(300), { launched: true });
  try {
    assert.equal(await runningJob(user, "import"), true);
    assert.equal(await runningJob(user, "export"), false);
    let outcome = await jobOutcome(user, id);
    assert.deepEqual(outcome, { status: "running", progress: null });
    assert.equal(await jobOutcome({ id: "someone-else" }, id), null);
    const list = await personJobs(user);
    assert.equal(list.length, 1);
    assert.equal(list[0].label.length, 200);
    assert.equal(list[0].status, "running");
    z.number().parse(list[0].startedAt);
    assert.equal(list[0].finishedAt, null);
  } finally {
    await finishJob(id, undefined, JSON.stringify({ value: { ok: 1 } }));
  }
  assert.deepEqual(await jobOutcome(user, id), { status: "done", value: { ok: 1 } });
  const row = await one<{ progress: number; status: string; error: string | null; expires_at: number }>("SELECT progress,status,error,expires_at FROM background_jobs WHERE id=?", id);
  assert.equal(Number(row?.progress), 1);
  assert.equal(row?.status, "done");
  // A second finish changes nothing (status='running' only).
  await finishJob(id, new Error("late"));
  assert.equal((await one<{ status: string }>("SELECT status FROM background_jobs WHERE id=?", id))?.status, "done");

  // A failed job keeps its progress and its error.
  const failed = await startJob(user, "export", "y");
  await run("UPDATE background_jobs SET progress=0.25 WHERE id=?", failed);
  await finishJob(failed, new Error("broken"));
  const f = await one<{ progress: number; status: string; error: string; outcome: string | null; expires_at: number | null }>(
    "SELECT progress,status,error,outcome,expires_at FROM background_jobs WHERE id=?",
    failed,
  );
  assert.deepEqual({ ...f, progress: Number(f?.progress) }, { progress: 0.25, status: "failed", error: "broken", outcome: null, expires_at: null });
  const views = await personJobs(user);
  assert.deepEqual(
    views.map((v) => [v.kind, v.status, v.progress, v.error]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [
      ["export", "failed", 0.25, "broken"],
      ["import", "done", 1, null],
    ],
  );

  // The sweep empties outcomes past their hour and removes rows older than a day.
  await sweepBackgroundJobs(Date.now() + 2 * 3_600_000);
  assert.equal((await one<{ outcome: string | null }>("SELECT outcome FROM background_jobs WHERE id=?", id))?.outcome, null);
  await sweepBackgroundJobs(Date.now() + 25 * 3_600_000);
  assert.equal((await all("SELECT id FROM background_jobs WHERE user_id='u-jobs'")).length, 0);
});

test("background jobs: a launched job reports its step while it runs", async () => {
  const user = { id: "u-step" };
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let reported!: () => void;
  const stepped = new Promise<void>((r) => (reported = r));
  let ran!: Promise<void>;
  const id = await launchJob(
    user,
    "import",
    "steps",
    async () => {
      await jobProgress(0.5, { phase: "create", done: 3, total: 6 });
      reported();
      await gate;
      return "fine";
    },
    (task) => {
      ran = new Promise<void>((done) => setImmediate(() => done(task())));
    },
  );
  await stepped;
  assert.deepEqual(await jobOutcome(user, id), { status: "running", progress: 0.5, step: { phase: "create", done: 3, total: 6 } });
  release();
  await ran;
  assert.deepEqual(await jobOutcome(user, id), { status: "done", value: "fine" });
});
