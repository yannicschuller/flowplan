// Restoring from a file the way the web app does it: a workspace's archive
// (POST /api/backup) and a backup of the instance (POST
// /api/admin/instance-backup) go up in parts, a background job checks and
// restores them, and nothing of the upload stays behind. Without
// background=1 – the apps, scripts – the answer comes at the end as before.
// The same for "Back up now" (POST /api/admin/backup-run).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-restore-jobs-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_BACKUP_FORMAT = "sqlite";
delete process.env.S3_BUCKET;
delete process.env.FLOWPLAN_ENCRYPTION_KEY;
delete process.env.FLOWPLAN_IMPORT_MAX_MB;
const { inRequestScope } = await import("./helpers/next-request");
const { onPostgres } = await import("./helpers/backend");
const { one, run, id } = await import("../lib/db");
const { createSession, cookieName, adminGroup } = await import("../lib/auth");
const { createWorkspace, createPage } = await import("../lib/seed");
const { exportArchive } = await import("../lib/archive");
const { jobOutcome, launchJob, cancelJob } = await import("../lib/background-jobs");
const { instanceBackupStream, pendingRestore, cancelRestore } = await import("../lib/instance-backup");
const { acquireRun } = await import("../lib/run-lock");
const uploads = await import("../app/api/uploads/[[...path]]/handler");
const backup = await import("../app/api/backup/handler");
const instance = await import("../app/api/admin/instance-backup/handler");
const general = await import("../app/api/[...path]/handler");

const APP = "https://flowplan.example.test";
async function person(groups: string[] = []) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,1)", uid, uid, "restore", `${uid}@example.test`);
  const { token } = await createSession(uid, groups, undefined, {}, new Headers());
  return { user: { id: uid, name: "restore", email: `${uid}@example.test`, groups, isAdmin: !!groups.length, disabled: 0, created_at: "" } as Identity, cookie: `${cookieName}=${token}` };
}
const owner = await person();
const admin = await person([adminGroup()]);
const wid = await createWorkspace(owner.user.id, "Archiv");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
await createPage(wid, space, owner.user.id, "Aus dem Archiv");
const pagesOf = async () => Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM pages WHERE workspace_id=?", wid))!.n);
const named = async (title: string) => Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM pages WHERE workspace_id=? AND title=?", wid, title))!.n);
const kept = () => ["imports", "uploads"].flatMap((name) => (existsSync(join(dir, "tmp", name)) ? readdirSync(join(dir, "tmp", name)) : []));

type Who = { cookie: string };
async function ask(who: Who, url: string, body: BodyInit | null, headers: Record<string, string>, handler: (req: Request) => Promise<Response>, method = "POST") {
  const length = body === null ? 0 : typeof body === "string" ? Buffer.byteLength(body) : (body as Uint8Array).byteLength;
  const req = new Request(`${APP}${url}`, { method, body, headers: { origin: APP, cookie: who.cookie, "content-length": String(length), ...headers } });
  const { value, settled } = await inRequestScope(req, () => handler(req));
  return { res: value, settled };
}
const json = { "content-type": "application/json" };
const start = (who: Who, fields: Record<string, string>, size: number) =>
  ask(who, "/api/uploads", JSON.stringify({ purpose: "import", name: "backup.zip", size, fields, partSize: 1024 * 1024 }), json, (req) => uploads.POST(req, { params: Promise.resolve({}) }));
async function inParts(who: Who, fields: Record<string, string>, bytes: Buffer) {
  const { res } = await start(who, fields, bytes.length);
  assert.equal(res.status, 200, await res.clone().text());
  const { id: upload } = (await res.json()) as { id: string };
  for (let at = 0; at < bytes.length; at += 1024 * 1024) {
    const part = await ask(who, `/api/uploads/${upload}?offset=${at}`, new Uint8Array(bytes.subarray(at, at + 1024 * 1024)), {}, (req) => uploads.PUT(req, { params: Promise.resolve({ path: [upload] }) }), "PUT");
    assert.equal(part.res.status, 200, await part.res.clone().text());
  }
  const done = await ask(who, `/api/uploads/${upload}/complete`, JSON.stringify({ size: bytes.length }), json, (req) => uploads.POST(req, { params: Promise.resolve({ path: [upload, "complete"] }) }));
  assert.equal(done.res.status, 200, await done.res.clone().text());
  return ((await done.res.json()) as { upload: string }).upload;
}
const job = async (answer: Response) => {
  assert.equal(answer.status, 202, await answer.clone().text());
  return ((await answer.json()) as { job: string }).job;
};
async function ended(who: { user: Identity }, jobId: string) {
  for (;;) {
    const state = await jobOutcome(who.user, jobId);
    if (state?.status !== "running") return state as { status: string; value: Record<string, unknown>; error: { status: number; message: string } } | null;
    await new Promise((r) => setTimeout(r, 5));
  }
}

test("a workspace's archive in parts is restored once by a background job, and nothing of it stays", async () => {
  const bytes = await exportArchive(owner.user, wid);
  const pages = await pagesOf();
  const upload = await inParts(owner, { workspaceId: wid, target: "archive" }, bytes);
  const url = `/api/backup?workspace=${wid}&background=1&upload=${upload}`;
  const key = { "idempotency-key": "restore-archive-1" };
  const first = await ask(owner, url, null, key, backup.POST);
  const started = await job(first.res);
  // The answer was lost: asked again, it is the same restore.
  assert.equal(await job((await ask(owner, url, null, key, backup.POST)).res), started);
  await first.settled;
  const outcome = await ended(owner, started);
  assert.equal(outcome?.status, "done", JSON.stringify(outcome));
  assert.equal(outcome!.value.pages, pages);
  assert.equal(await named("Aus dem Archiv"), 2);
  assert.equal(await jobOutcome(admin.user, started), null, "somebody else's job is unknown");
  assert.deepEqual(kept(), []);
  // Once used, the upload is gone.
  assert.equal((await ask(owner, url, null, {}, backup.POST)).res.status, 410);
});

test("the archive as the body: without background=1 the result itself, with it a job; cancelled while it reads, nothing is made", async () => {
  const bytes = new Uint8Array(await exportArchive(owner.user, wid));
  const before = await named("Aus dem Archiv");
  const pages = await pagesOf();
  const plain = await ask(owner, `/api/backup?workspace=${wid}`, bytes, { "content-type": "application/zip" }, backup.POST);
  assert.equal(plain.res.status, 200);
  assert.equal(((await plain.res.json()) as { pages: number }).pages, pages);
  assert.equal(await named("Aus dem Archiv"), before * 2);

  // Another one runs: refused with which one.
  let go!: () => void;
  const waiting = new Promise<void>((resolve) => (go = resolve));
  const other = await launchJob(owner.user, "archive", "Flowplan", () => waiting);
  const busy = await ask(owner, `/api/backup?workspace=${wid}&background=1`, bytes, {}, backup.POST);
  assert.equal(busy.res.status, 409);
  assert.equal(((await busy.res.json()) as { running: { job: string } }).running.job, other);
  go();
  await ended(owner, other);

  const { importArchive } = await import("../lib/archive");
  let read!: () => void;
  const reading = new Promise<void>((resolve) => (read = resolve));
  const cancelled = await launchJob(owner.user, "archive", "Flowplan", async () => (await reading, importArchive(owner.user, wid, Buffer.from(bytes))), undefined, { cancellable: true });
  assert.equal(await cancelJob(owner.user, cancelled), true);
  read();
  assert.equal((await ended(owner, cancelled))?.error.status, 499);
  assert.equal(await named("Aus dem Archiv"), before * 2);
});

test("a restore says how far it is from reading the archive to putting its files in place", async () => {
  mkdirSync(join(dir, "uploads"), { recursive: true });
  for (let i = 0; i < 4; i++) {
    const pid = await createPage(wid, space, owner.user.id, `Seite ${i}`);
    const fid = id();
    writeFileSync(join(dir, "uploads", fid), `FILE ${i}`);
    await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pid, "a.txt", "text/plain", 6, owner.user.id);
  }
  const bytes = await exportArchive(owner.user, wid);
  const zip = join(dir, "with-files.zip");
  writeFileSync(zip, bytes);
  const { importArchive } = await import("../lib/archive");
  // What the window that waits would see; from disk the files are only moved,
  // at once, from memory they are written.
  const followed = async (source: string | Buffer) => {
    const states: { progress: number | null; step?: { phase: string; done: number; total: number }; cancellable?: true }[] = [];
    // The clock in leaps, so everything is reported that could be.
    const now = Date.now;
    let ahead = 0;
    Date.now = () => now() + (ahead += 600);
    try {
      const restored = await launchJob(owner.user, "archive", "Flowplan", () => importArchive(owner.user, wid, source), undefined, { cancellable: true });
      for (;;) {
        const state = await jobOutcome(owner.user, restored);
        if (state?.status !== "running") {
          assert.equal(state?.status, "done", JSON.stringify(state));
          break;
        }
        states.push(state);
        await new Promise((r) => setImmediate(r));
      }
    } finally {
      Date.now = now;
    }
    // The pages PostgreSQL counts in the transaction are written beside it:
    // with this clock they may overtake each other.
    const shares = states.flatMap((s) => (s.progress === null || (s.step?.phase === "write" && s.step.done) ? [] : [s.progress]));
    assert.deepEqual(shares, [...shares].sort((a, b) => a - b), "the share only grows");
    return states;
  };
  assert.ok((await followed(zip)).some((s) => s.progress && !s.step && s.progress <= 0.1 && s.cancellable), "the archive is read");
  const files = (await followed(bytes)).filter((s) => s.step?.phase === "files");
  assert.deepEqual([...new Set(files.map((s) => s.step!.total))], [4]);
  assert.ok(files.some((s) => s.step!.done > 0) && files.every((s) => !s.cancellable));
});

test("the parts of a restore keep to its rights and limits, and its upload is no way around the import limit", async () => {
  const stranger = await person();
  assert.equal((await start(stranger, { workspaceId: wid, target: "archive" }, 1000)).res.status, 403);
  assert.equal((await start(owner, { workspaceId: wid, target: "archive" }, 2 * 1024 ** 3 + 1)).res.status, 413);
  assert.equal((await start(owner, { target: "instance" }, 1000)).res.status, 403);
  process.env.FLOWPLAN_IMPORT_MAX_MB = "1";
  try {
    const upload = await inParts(owner, { workspaceId: wid, target: "archive" }, Buffer.alloc(1024 * 1024 + 1, 1));
    const query = new URLSearchParams({ workspaceId: wid, spaceId: space, source: "obsidian", mode: "pages", name: "x.zip", upload });
    const { res } = await ask(owner, `/api/import/source?${query}`, null, {}, (req) => general.POST(req as never, { params: Promise.resolve({ path: ["import", "source"] }) }));
    assert.equal(res.status, 413, await res.clone().text());
  } finally {
    delete process.env.FLOWPLAN_IMPORT_MAX_MB;
  }
});

test("a backup of the instance in parts is checked by a background job and staged; what is no backup is refused", async (t) => {
  if (onPostgres) return t.skip("the copy of a SQLite instance");
  const chunks: Buffer[] = [];
  for await (const chunk of await instanceBackupStream()) chunks.push(chunk as Buffer);
  const before = kept();
  const upload = await inParts(admin, { target: "instance" }, Buffer.concat(chunks));
  const url = (name: string) => `/api/admin/instance-backup?name=flowplan.zip&background=1&upload=${name}`;
  assert.equal((await ask(owner, url(upload), null, {}, instance.POST)).res.status, 403);
  const { res, settled } = await ask(admin, url(upload), null, { "idempotency-key": "restore-instance-1" }, instance.POST);
  const started = await job(res);
  await settled;
  const outcome = await ended(admin, started);
  assert.equal(outcome?.status, "done", JSON.stringify(outcome));
  assert.equal(pendingRestore()?.workspaces, 1);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='instance.restore.staged' AND actor_id=?", admin.user.id));
  assert.deepEqual(kept(), before);
  cancelRestore();

  const nonsense = await ask(admin, "/api/admin/instance-backup?name=x.zip&background=1", new Uint8Array(Buffer.from("no backup")), {}, instance.POST);
  const refused = await job(nonsense.res);
  await nonsense.settled;
  const failed = await ended(admin, refused);
  assert.equal(failed?.status, "failed");
  assert.ok(failed!.error.message);
  assert.equal(pendingRestore(), null);
  assert.deepEqual(readdirSync(join(dir, "tmp")).filter((name) => name.startsWith("instance-upload-")), []);
});

test("\"Back up now\" in the background answers at once, a failed run is its result", async () => {
  const post = (body: unknown) => ask(admin, "/api/admin/backup-run", JSON.stringify(body), json, (req) => general.POST(req as never, { params: Promise.resolve({ path: ["admin", "backup-run"] }) }));
  const { res, settled } = await post({ background: true });
  const started = await job(res);
  await settled;
  const done = await ended(admin, started);
  assert.equal(done?.status, "done", JSON.stringify(done));
  assert.equal(done!.value.error, null);
  assert.match(String(done!.value.name), /^flowplan-/);

  // One at a time: a second press is refused at once, on every instance.
  const lock = await acquireRun("scheduledBackupRun", { trigger: "backup" });
  try {
    assert.equal((await post({ background: true })).res.status, 409);
  } finally {
    await lock.finish(null);
  }
  // The apps and scripts wait for the result.
  const waited = await post({});
  assert.equal(waited.res.status, 200);
  assert.equal(((await waited.res.json()) as { error: string | null }).error, null);
});
