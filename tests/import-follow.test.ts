// A background import the browser follows (#1819): one failed answer must not
// end the waiting while the server goes on, a job whose end could not be
// written must not block the next import, and cancelling stops before the
// first change only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate, setInterval } from "node:timers/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-import-follow-"));
const { run, one, id } = await import("../modules/platform/db");
const { orm } = await import("../modules/platform/orm");
const jobs = await import("../modules/platform/background-jobs");
const { waitForJob, refusal, ImportBusy, ImportCancelled } = await import("../modules/files/ui/import-client");

const owner = { id: id() };
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", owner.id, owner.id, "follow", "follow@example.test");
const JOB = "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00";
const json = <T>(body: T, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// A job runs beside the test: asked until it is over.
async function over(job: string) {
  for await (const _ of setInterval(5)) if ((await jobs.jobOutcome(owner, job))?.status !== "running") return;
}
function replaceGlobal<T>(name: string, value: T) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return () => {
    if (previous) Object.defineProperty(globalThis, name, previous);
  };
}

// The answers one after the other, without the real waiting between them.
async function follow(answers: (Response | Error)[]) {
  const realTimeout = globalThis.setTimeout;
  let asked = 0;
  const answer = async () => {
    const next = answers[asked++];
    if (!next) throw new Error("asked too often");
    if (next instanceof Error) throw next;
    return next;
  };
  const restore = [replaceGlobal("fetch", answer), replaceGlobal("setTimeout", (run: () => void) => realTimeout(run, 0))];
  try {
    return { value: await waitForJob(JOB, () => {}), asked };
  } finally {
    for (const back of restore) back();
  }
}

test("a busy server, a limit, a proxy's page or no connection: asks again until the import is done", async () => {
  const { value, asked } = await follow([
    json({ error: "Interner Fehler" }, 500),
    json({ error: "Zu viele Anfragen" }, 429),
    new Response("<html>timeout</html>", { status: 524 }),
    new Response("<html>back soon</html>", { status: 200 }),
    new Error("offline"),
    json({ status: "running", progress: 0.4 }),
    json({ status: "done", result: { pages: 3 } }),
  ]);
  assert.deepEqual(value, { pages: 3 });
  assert.equal(asked, 7);
});
test("an answer that settles it ends the waiting", async () => {
  await assert.rejects(follow([json({ error: "Der Import wurde unterbrochen, zum Beispiel durch einen Neustart des Servers. Bitte starte ihn erneut." }, 410)]));
  await assert.rejects(follow([json({ status: "failed", code: 502, error: "Notion antwortet nicht." })]), /Notion/);
  await assert.rejects(follow([json({ status: "failed", code: 499, error: "Der Import wurde abgebrochen." })]), ImportCancelled);
});
test("the refusal of a second import names the one that runs", () => {
  const busy = refusal(409, { error: "Es läuft schon ein Import. Bitte warte, bis er fertig ist.", running: { job: JOB, label: "Notion" } });
  assert.ok(busy instanceof ImportBusy);
  assert.deepEqual(busy.running, { job: JOB, label: "Notion" });
  assert.ok(!(refusal(409, { error: "Etwas anderes" }) instanceof ImportBusy));
});
test("an import whose end could not be written does not block the next one", async () => {
  const job = await jobs.launchJob(owner, "import", "Notion", () => 1);
  await over(job);
  // As if the last write had failed: the row still says "running".
  await run("UPDATE background_jobs SET status='running',outcome=NULL,finished_at=NULL WHERE id=?", job);
  assert.equal(await jobs.runningJob(owner, "import"), false);
  assert.equal(await jobs.jobOutcome(owner, job), null);
  await run("DELETE FROM background_jobs WHERE id=?", job);
});
test("once it writes, an import is no longer cancelled", async () => {
  let writes!: () => void, release!: () => void;
  const writing = new Promise<void>((resolve) => (writes = resolve)),
    waiting = new Promise<void>((resolve) => (release = resolve));
  const job = await jobs.launchJob(
    owner,
    "import",
    "Notion",
    async () => {
      await jobs.jobWrites();
      writes();
      await waiting;
      await jobs.jobStopPoint();
      return "written";
    },
    undefined,
    { cancellable: true },
  );
  await writing;
  assert.equal(await jobs.cancelJob(owner, job), false);
  const state = await jobs.jobOutcome(owner, job);
  assert.ok(state && !("cancellable" in state && state.cancellable));
  release();
  await over(job);
  assert.deepEqual(await jobs.jobOutcome(owner, job), { status: "done", value: "written" });
  assert.equal((await one<{ error: string | null }>("SELECT error FROM background_jobs WHERE id=?", job))?.error, null);
});
test("asked to cancel just before it writes, it stops without writing", async () => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  let wrote = false;
  const job = await jobs.launchJob(
    owner,
    "import",
    "Notion",
    async () => {
      await waiting;
      await jobs.jobWrites();
      wrote = true;
    },
    undefined,
    { cancellable: true },
  );
  assert.equal(await jobs.cancelJob(owner, job), true);
  assert.equal((await jobs.personJobs(owner)).find((j) => j.id === job)?.error, null, "the mark is not an error");
  release();
  await over(job);
  assert.equal((await jobs.jobOutcome(owner, job))?.status, "failed");
  assert.equal(wrote, false);
});

test("cancelled, and whether it was cannot be read: it does not write", async (t) => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  let wrote = false;
  const job = await jobs.launchJob(
    owner,
    "import",
    "Notion",
    async () => {
      await waiting;
      const broken = t.mock.method(orm, "select", () => ({ from: () => ({ where: () => Promise.reject(new Error("no connection")) }) }));
      try {
        await jobs.jobWrites();
        wrote = true;
      } finally {
        broken.mock.restore();
      }
    },
    undefined,
    { cancellable: true },
  );
  assert.equal(await jobs.cancelJob(owner, job), true);
  release();
  await over(job);
  assert.equal((await jobs.jobOutcome(owner, job))?.status, "failed");
  assert.equal(wrote, false);
});

test("an import that ends while its state is being read is done, not interrupted", async () => {
  // PostgreSQL: the row read as running arrives after the end was written.
  for (let round = 0; round < 40; round++) {
    const job = await jobs.launchJob(owner, "import", "short", async () => round);
    const seen = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        for (let turn = 0; turn < i; turn++) await setImmediate();
        return await jobs.jobOutcome(owner, job);
      }),
    );
    assert.ok(seen.every(Boolean), `round ${round}: ${seen.map((s) => s?.status ?? "interrupted").join(", ")}`);
  }
});
