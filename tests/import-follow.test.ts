// A background import the browser follows (#1819): one failed answer must not
// end the waiting while the server goes on, a job whose end could not be
// written must not block the next import, and cancelling stops before the
// first change only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-import-follow-"));
const { run, one, id } = await import("../lib/db");
const jobs = await import("../lib/background-jobs");
const { waitForJob, refusal, importZipFile, ImportBusy, ImportCancelled } = await import("../components/import-client");

const owner = { id: id() };
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", owner.id, owner.id, "follow", "follow@example.test");
const JOB = "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// The answers one after the other, without the real waiting between them.
async function follow(answers: (Response | Error)[]) {
  const realFetch = globalThis.fetch,
    realTimeout = globalThis.setTimeout;
  let asked = 0;
  globalThis.fetch = (async () => {
    const next = answers[asked++];
    if (!next) throw new Error("asked too often");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  globalThis.setTimeout = ((run: () => void) => realTimeout(run, 0)) as typeof setTimeout;
  try {
    return { value: await waitForJob(JOB, () => {}), asked };
  } finally {
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realTimeout;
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
  while ((await jobs.jobOutcome(owner, job))?.status === "running") await new Promise((r) => setTimeout(r, 5));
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
  assert.equal(((await jobs.jobOutcome(owner, job)) as { cancellable?: boolean }).cancellable, undefined);
  release();
  while ((await jobs.jobOutcome(owner, job))?.status === "running") await new Promise((r) => setTimeout(r, 5));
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
  while ((await jobs.jobOutcome(owner, job))?.status === "running") await new Promise((r) => setTimeout(r, 5));
  assert.equal((await jobs.jobOutcome(owner, job))?.status, "failed");
  assert.equal(wrote, false);
});

test("an import that ends while its state is being read is done, not interrupted", async () => {
  // PostgreSQL: the row read as running arrives after the end was written.
  for (let round = 0; round < 40; round++) {
    const job = await jobs.launchJob(owner, "import", "short", async () => round);
    const seen = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        await new Promise((resolve) => setTimeout(resolve, i / 4));
        return await jobs.jobOutcome(owner, job);
      }),
    );
    assert.ok(seen.every(Boolean), `round ${round}: ${seen.map((s) => s?.status ?? "interrupted").join(", ")}`);
  }
});

test("a ZIP import starts once however often its upload is sent, and its job is followed", async () => {
  const sent: { url: string; key: string | undefined; form: FormData }[] = [];
  // The first answer is lost on the way, the second arrives.
  class Request {
    upload = { addEventListener() {}, onload: null as null | (() => void) };
    status = 0;
    responseText = "";
    onload!: () => void;
    onerror!: () => void;
    headers: Record<string, string> = {};
    url = "";
    open(_method: string, url: string) {
      this.url = url;
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name] = value;
    }
    addEventListener() {}
    send(form: FormData) {
      sent.push({ url: this.url, key: this.headers["Idempotency-Key"], form });
      this.upload.onload?.();
      if (sent.length === 1) return void setImmediate(() => this.onerror());
      this.status = 202;
      this.responseText = JSON.stringify({ job: JOB });
      setImmediate(() => this.onload());
    }
  }
  const real = { XMLHttpRequest: globalThis.XMLHttpRequest, fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, window: (globalThis as { window?: unknown }).window };
  const answers = [json({ status: "running", progress: 0.2, step: { phase: "create", done: 2, total: 9 } }), json({ status: "done", result: { rootIds: ["a"], pages: 9, databases: 2, whiteboards: 1, rows: 4, files: 3 } })];
  Object.assign(globalThis, { XMLHttpRequest: Request, fetch: async () => answers.shift(), setTimeout: (run: () => void) => real.setTimeout(run, 0), window: { addEventListener() {}, removeEventListener() {} } });
  const shown: unknown[] = [];
  try {
    const outcome = await importZipFile({ workspaceId: "w", spaceId: "s", file: new File(["zip"], "export.zip") }, (progress) => shown.push(progress));
    assert.deepEqual(outcome, { rootIds: ["a"], pages: 6, folders: undefined, databases: 2, whiteboards: 1, rows: 4, files: 3 });
  } finally {
    Object.assign(globalThis, real);
  }
  assert.equal(sent.length, 2);
  assert.ok(sent[0].key && sent[0].key === sent[1].key, "the same key");
  assert.equal(sent[0].form.get("background"), "1");
  assert.deepEqual(shown.at(-1), { phase: "work", share: 0.2 });
});
