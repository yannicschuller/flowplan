// Large exports in the background (lib/stored-exports.ts): a space as
// Markdown, e-book, PDF or print view and the workspace's archive answer at
// once with a job, whose file is fetched by whoever exported it and gone
// soon after. Without background=1 – scripts with a token – the answer is the
// file itself. Cancelled, the thread ends and nothing stays.
import { after as afterAll, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import type { Identity } from "../lib/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-export-jobs-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_WORKERS = "1";
delete process.env.S3_BUCKET;
delete process.env.FLOWPLAN_ENCRYPTION_KEY;
const { inRequestScope } = await import("./helpers/next-request");
const { one, run, id } = await import("../lib/db");
const { createSession, cookieName } = await import("../lib/auth");
const { createWorkspace, createPage } = await import("../lib/seed");
const { cancelJob, jobOutcome } = await import("../lib/background-jobs");
const { launchExport, storedExport, sweepStoredExports, AGAIN_MS, KEEP_MS } = await import("../lib/stored-exports");
const { offThread, resetWorkerPool, stopWorkers } = await import("../lib/worker-pool");
const markdown = await import("../app/api/markdown-export/handler");
const epub = await import("../app/api/export/epub/handler");
const print = await import("../app/api/export/pdf/handler");
const archive = await import("../app/api/backup/handler");
const file = await import("../app/api/export/file/handler");
afterAll(() => stopWorkers());

const APP = "https://flowplan.example.test";
async function person() {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,1)", uid, uid, "export", `${uid}@example.test`);
  const { token } = await createSession(uid, [], undefined, {}, new Headers());
  return { user: { id: uid, name: "export", email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity, cookie: `${cookieName}=${token}; flowplan_locale=en` };
}
const me = await person();
const other = await person();
const wid = await createWorkspace(me.user.id, "Exporte");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
for (let n = 1; n <= 12; n++) {
  const page = await createPage(wid, space, me.user.id, `Seite ${n}`);
  await run("UPDATE documents SET html=? WHERE page_id=?", `<p>Inhalt ${n}</p>`, page);
}
const kept = () => (existsSync(join(dir, "tmp", "exports")) ? readdirSync(join(dir, "tmp", "exports")) : []);
// What is still there some minutes later.
const keptAfter = async (ms: number) => {
  await sweepStoredExports(Date.now() + ms);
  return kept();
};
// As if nothing had happened to the file for so long.
const age = (folder: string, ms: number) => {
  const at = new Date(Date.now() - ms);
  for (const name of readdirSync(folder)) utimesSync(join(folder, name), at, at);
  utimesSync(folder, at, at);
};

async function ask(who: { cookie: string }, url: string, handler: (req: Request) => Promise<Response>, body?: unknown) {
  const req = new Request(`${APP}${url}`, { headers: { origin: APP, cookie: who.cookie, "content-type": "application/json" }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  const { value, settled } = await inRequestScope(req, () => handler(req));
  return { res: value, settled };
}
async function ended(who: { user: Identity }, job: string, seen: string[] = []) {
  for (;;) {
    const state = await jobOutcome(who.user, job);
    if (state?.status !== "running") return state as { status: string; value: { file: string; size: number }; error: { status: number; message: string } };
    if (state.step) seen.push(`${state.step.phase} ${state.step.done}/${state.step.total}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

test("a space as Markdown: a job, its file fetched by whoever exported it", async () => {
  const body = { spaceId: space, format: "zip" };
  const { res, settled } = await ask(me, "/api/markdown-export?background=1", markdown.POST, body);
  assert.equal(res.status, 202, await res.clone().text());
  const { job } = (await res.json()) as { job: string };
  await settled;
  const done = await ended(me, job);
  assert.equal(done.status, "done", JSON.stringify(done));
  // The title stays out of the job's row.
  assert.deepEqual(Object.keys(done.value).sort(), ["file", "size"]);
  assert.equal(await jobOutcome(other.user, job), null);
  const url = `/api/export/file?id=${done.value.file}`;
  assert.equal((await ask(other, url, file.GET)).res.status, 410);

  // A download that breaks off may be tried again.
  const broken = (await ask(me, url, file.GET)).res;
  await broken.body!.cancel();
  const got = (await ask(me, url, file.GET)).res;
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "application/zip");
  assert.match(got.headers.get("content-disposition")!, /^attachment; .*\.zip/);
  assert.equal(got.headers.get("content-length"), String(done.value.size));
  const bytes = Buffer.from(await got.arrayBuffer());
  assert.equal(bytes.length, done.value.size);
  assert.equal(bytes.subarray(0, 2).toString(), "PK");
  // Android's download manager and others ask twice: still there, and gone
  // some minutes later.
  assert.equal((await keptAfter(AGAIN_MS / 2)).length, 1);
  const again = (await ask(me, url, file.GET)).res;
  assert.ok(Buffer.from(await again.arrayBuffer()).equals(bytes));
  assert.deepEqual(await keptAfter(AGAIN_MS + 60_000), []);
  assert.equal((await ask(me, url, file.GET)).res.status, 410);

  // Scripts get the file itself, no job.
  const direct = (await ask(me, "/api/markdown-export", markdown.POST, body)).res;
  assert.equal(direct.status, 200);
  assert.equal(Buffer.from(await direct.arrayBuffer()).subarray(0, 2).toString(), "PK");
  // What cannot be exported is refused at once.
  assert.equal((await ask(me, "/api/markdown-export?background=1", markdown.POST, { format: "zip" })).res.status, 400);
});

test("e-book, print view and the workspace's archive the same way, in the reader's language", async () => {
  for (const [url, handler, type, first] of [
    [`/api/export/epub?space=${space}`, epub.GET, "application/epub+zip", "PK"],
    [`/api/export/pdf?space=${space}`, print.GET, "text/html; charset=utf-8", "<!"],
    [`/api/backup?workspace=${wid}`, archive.GET, "application/zip", "PK"],
  ] as const) {
    const { res, settled } = await ask(me, `${url}&background=1`, handler);
    assert.equal(res.status, 202, await res.clone().text());
    await settled;
    const done = await ended(me, ((await res.json()) as { job: string }).job);
    assert.equal(done.status, "done", JSON.stringify(done));
    const got = (await ask(me, `/api/export/file?id=${done.value.file}`, file.GET)).res;
    assert.equal(got.headers.get("content-type"), type);
    const text = Buffer.from(await got.arrayBuffer());
    assert.equal(text.subarray(0, 2).toString(), first);
    if (first !== "<!") continue;
    assert.match(text.toString(), /<h2>Contents<\/h2>/);
    // A page of its own when its address is opened: as closed as without a job.
    assert.match(got.headers.get("content-security-policy")!, /^default-src 'none';/);
    assert.equal(got.headers.get("referrer-policy"), "no-referrer");
  }
  assert.deepEqual(await keptAfter(AGAIN_MS + 60_000), []);
  assert.equal((await ask(other, `/api/backup?workspace=${wid}&background=1`, archive.GET)).res.status, 403);
});

const stub = (source: string) => resetWorkerPool(new URL(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`));

test("the thread's steps reach the job; cancelled, the thread ends and no file is kept", async () => {
  // A thread that says which page it is at and never ends.
  await stub(`
    import { parentPort } from "node:worker_threads";
    parentPort.on("message", (m) => { parentPort.postMessage({ id: m.id, step: [3, 12] }); setInterval(() => {}, 1000); });
    parentPort.postMessage({ ready: true });`);
  try {
    const never = (job: object) => offThread<Response>("export.epub", [], async () => new Response(""), job);
    const job = await launchExport(me.user, "EPUB", never);
    for (;;) {
      const state = (await jobOutcome(me.user, job)) as { step?: unknown; cancellable?: boolean };
      if (state.step) {
        assert.deepEqual(state.step, { phase: "prepare", done: 3, total: 12 });
        assert.equal(state.cancellable, true);
        break;
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(await cancelJob(other.user, job), false);
    assert.equal(await cancelJob(me.user, job), true);
    const end = await ended(me, job);
    assert.equal(end.status, "failed");
    assert.equal(end.error.status, 499);
    assert.deepEqual(kept(), []);
  } finally {
    await resetWorkerPool();
  }
});

test("a large file is kept in pieces; cancelled while it is being kept it goes, one nobody fetched after an hour", async () => {
  const size = 40 * 1024 * 1024 + 7;
  const made = (chunk: number, slow?: () => Promise<void>) => async () => {
    let left = size;
    return new Response(
      new ReadableStream({
        async pull(controller) {
          await slow?.();
          if (!left) return controller.close();
          const n = Math.min(left, chunk);
          controller.enqueue(new Uint8Array(n).fill(left % 251));
          left -= n;
        },
      }),
    );
  };
  // A download over a slow line, longer than the file is kept: each piece
  // sent keeps the rest.
  const large = await ended(me, await launchExport(me.user, "Flowplan", made(700_001)));
  const slow = (await storedExport(me.user.id, large.value.file)).body!.getReader();
  let got = 0;
  for (let part = await slow.read(); !part.done; part = await slow.read()) {
    got += part.value.byteLength;
    assert.equal((await keptAfter(120_000)).length, 1);
    age(join(dir, "tmp", "exports", kept()[0]), KEEP_MS - 60_000);
  }
  assert.equal(got, size);
  assert.deepEqual(await keptAfter(AGAIN_MS + 60_000), []);

  const first = await ended(me, await launchExport(me.user, "Flowplan", made(700_001)));
  assert.equal(first.value.size, size);
  assert.deepEqual(readdirSync(join(dir, "tmp", "exports", kept()[0])).sort(), ["000000", "000001", "000002", "meta.json"]);
  const whole = Buffer.from(await (await storedExport(me.user.id, first.value.file)).arrayBuffer());
  const expected = Buffer.from(await (await made(700_001)()).arrayBuffer());
  assert.ok(whole.equals(expected));
  assert.deepEqual(await keptAfter(AGAIN_MS + 60_000), []);

  const job = await launchExport(me.user, "Flowplan", made(1000, () => new Promise((r) => setTimeout(r, 20))));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(await cancelJob(me.user, job), true);
  assert.equal((await ended(me, job)).error.status, 499);
  assert.deepEqual(kept(), []);

  const left = await ended(me, await launchExport(me.user, "Flowplan", async () => new Response("kept")));
  await sweepStoredExports();
  assert.equal(kept().length, 1);
  const folder = join(dir, "tmp", "exports", kept()[0]);
  age(folder, KEEP_MS + 60_000);
  await sweepStoredExports();
  await assert.rejects(storedExport(me.user.id, left.value.file), { status: 410 });
});

test("with a key for the instance's files, an export waiting to be fetched is sealed as well", async () => {
  process.env.FLOWPLAN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  try {
    const done = await ended(me, await launchExport(me.user, "Flowplan", async () => new Response("Nur für mich", { headers: { "content-disposition": "attachment; filename=geheim" } })));
    const folder = join(dir, "tmp", "exports", kept()[0]);
    for (const name of readdirSync(folder)) assert.doesNotMatch(readFileSync(join(folder, name), "latin1"), /Nur|geheim/);
    assert.equal(await (await storedExport(me.user.id, done.value.file)).text(), "Nur für mich");
  } finally {
    delete process.env.FLOWPLAN_ENCRYPTION_KEY;
  }
});
