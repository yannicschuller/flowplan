import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A minimal S3 stand-in: path-style objects in memory.
const objects = new Map<string, Buffer>();
const parts = new Map<string, Buffer>();
const requests: string[] = [];
const failing = new Set<string>();
// Keys whose requests wait until they are let go; a deletion passes them.
const held = new Map<string, Promise<void>>();
const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    for (const [key, gate] of held) if (req.method !== "DELETE" && !req.headers["x-amz-copy-source"] && (req.url || "").includes(key)) await gate;
    const path = decodeURIComponent(req.url || "");
    requests.push(`${req.method} ${path}`);
    assert.match(String(req.headers.authorization), /^AWS4-HMAC-SHA256 /);
    if ([...failing].some((key) => path.endsWith(key))) {
      res.writeHead(500).end();
      return;
    }
    const url = new URL(req.url || "", "http://x");
    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = `/bucket/${url.searchParams.get("prefix") || ""}`;
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => `<Contents><Key>${k.slice("/bucket/".length)}</Key></Contents>`);
      return void res.writeHead(200).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${keys.join("")}</ListBucketResult>`);
    }
    // CopyObject.
    const source = req.headers["x-amz-copy-source"];
    if (req.method === "PUT" && typeof source === "string") {
      const body = objects.get(decodeURIComponent(source));
      if (!body) return void res.writeHead(404).end();
      objects.set(path, body);
      return void res.writeHead(200).end("<CopyObjectResult/>");
    }
    // Multipart uploads: the parts under their upload's name, joined at the end.
    if (url.searchParams.has("uploads")) return void res.writeHead(200).end(`<UploadId>${url.pathname}</UploadId>`);
    if (req.method === "PUT" && url.searchParams.has("partNumber")) {
      parts.set(`${url.pathname}#${url.searchParams.get("partNumber")!.padStart(5, "0")}`, Buffer.concat(chunks));
      return void res.writeHead(200, { etag: '"x"' }).end();
    }
    if (req.method === "POST") {
      const mine = [...parts.keys()].filter((k) => k.startsWith(`${url.pathname}#`)).sort();
      objects.set(decodeURIComponent(url.pathname), Buffer.concat(mine.map((k) => parts.get(k)!)));
      for (const k of mine) parts.delete(k);
      return void res.writeHead(200).end("<CompleteMultipartUploadResult/>");
    }
    if (req.method === "PUT") objects.set(path, Buffer.concat(chunks));
    if (req.method === "DELETE") objects.delete(path);
    if (req.method === "GET") {
      const body = objects.get(path);
      if (!body) return void res.writeHead(404).end();
      return void res.writeHead(200).end(body);
    }
    res.writeHead(200).end();
  });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const port = (server.address() as { port: number }).port;
// Not closed in an after() hook: node:test may run a top-level hook while
// the file still awaits between tests, and later tests would find the
// server gone. unref() lets the process end without it.
server.unref();

const dir = mkdtempSync(join(tmpdir(), "flowplan-storage-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.S3_ENDPOINT = `http://127.0.0.1:${port}`;
process.env.S3_BUCKET = "bucket";
process.env.S3_ACCESS_KEY_ID = "key";
process.env.S3_SECRET_ACCESS_KEY = "secret";
const { run, id, one, transaction } = await import("../lib/db");
const { ensureLocal, storageStatus, kickStorage, putObject, queueUnmirrored, storageConfig, SINGLE_PUT_BYTES } = await import("../lib/storage");
const { createWorkspace, createPage } = await import("../lib/seed");
const user = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user, user, "S", "s@example.test");
const workspace = await createWorkspace(user, "Speicher");
const space = String((await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", workspace))!.id);
const page = await createPage(workspace, space, user, "Dateien");

const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
const object = (key: string) => `/bucket/flowplan/uploads/${key}`;
const until = async (check: () => boolean | Promise<boolean>, label: string) => {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`timed out: ${label}`);
};
async function addFile(content: string) {
  const fid = id();
  writeFileSync(join(uploads, fid), content);
  await run(
    "INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)",
    fid,
    page,
    "a.txt",
    "text/plain",
    content.length,
    "u",
  );
  return fid;
}

test("new files are uploaded, deleted files removed, rolled back files never sent", async () => {
  const fid = await addFile("hallo");
  await until(() => objects.has(object(fid)), "upload");
  assert.equal(objects.get(object(fid))!.toString(), "hallo");
  await until(async () => (await storageStatus()).enabled && (await storageStatus()).pending === 0, "queue empty");

  const ghost = id();
  await assert.rejects(async () =>
    await transaction(async () => {
      writeFileSync(join(uploads, ghost), "weg");
      await run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,?,?,?,?)", ghost, page, "b", "text/plain", 3);
      throw new Error("abort");
    }),
  );
  assert.equal(await one("SELECT 1 FROM storage_queue WHERE key=?", ghost), undefined);

  await run("DELETE FROM files WHERE id=?", fid);
  await until(() => !objects.has(object(fid)), "delete");
  // Moved aside, not lost: the scheduled backups may still refer to it.
  const moved = [...objects.keys()].filter((k) => k.startsWith(`/bucket/flowplan/.deleted/uploads/${fid}.`));
  assert.equal(moved.length, 1);
  assert.equal(objects.get(moved[0])!.toString(), "hallo");
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!requests.some((r) => r.includes(ghost)), "rolled back file stays local");
});

test("a container without the local file fetches it from the bucket", async () => {
  const fid = await addFile("aus dem Bucket");
  await until(() => objects.has(object(fid)), "upload");
  rmSync(join(uploads, fid));
  assert.equal(await ensureLocal(fid), true);
  assert.equal(readFileSync(join(uploads, fid), "utf8"), "aus dem Bucket");
  assert.equal(await ensureLocal("../etc"), false, "keys stay inside uploads");
  assert.equal(await ensureLocal(id()), false);
});

test("failed uploads are retried with backoff instead of lost", async () => {
  const fid = id();
  failing.add(fid);
  writeFileSync(join(uploads, fid), "später");
  await run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,?,?,?,?)", fid, page, "c", "text/plain", 6);
  await until(
    async () => Number((await one<{ attempts: number }>("SELECT attempts FROM storage_queue WHERE key=?", fid))?.attempts) > 0,
    "retry scheduled",
  );
  assert.equal((await storageStatus()).enabled && (await storageStatus()).failing, true);
  failing.delete(fid);
  await run("UPDATE storage_queue SET next_at=0 WHERE key=?", fid);
  kickStorage();
  await until(() => objects.has(object(fid)), "retried upload");
  assert.ok(existsSync(join(uploads, fid)));
});

test("deleted files leave the bucket once no kept backup refers to them", async () => {
  const { runScheduledBackup } = await import("../lib/scheduled-backup");
  const now = Date.now();
  const trash = (fid: string, at: number) => `/bucket/flowplan/.deleted/uploads/${fid}.${at}`;
  // Moved before the oldest kept backup: goes.
  const longAgo = trash(id(), now - 30 * 86_400_000);
  // Moved since: a kept backup may refer to it.
  const recent = trash(id(), now - 3 * 86_400_000);
  // Moved before, but the instance has it again: goes.
  const back = await addFile("wieder da");
  await until(() => objects.has(object(back)), "upload");
  await until(async () => !(await one("SELECT 1 FROM storage_queue WHERE key=?", back)), "queue empty");
  const again = trash(back, now - 60_000);
  for (const key of [longAgo, recent, again]) objects.set(key, Buffer.from("alt"));
  // The oldest kept backup is from 5 days ago.
  objects.set(`/bucket/flowplan/backups/flowplan-${new Date(now - 5 * 86_400_000).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.sqlite`, Buffer.from("x"));
  const result = await runScheduledBackup(now);
  assert.equal(result.error, null);
  assert.ok(!objects.has(longAgo));
  assert.ok(objects.has(recent), "a kept backup may still need it");
  assert.ok(!objects.has(again), "the file is in uploads/ again");

  // Without scheduled backups nothing would remove it: deleted right away.
  await run("INSERT INTO instance_settings(key,value) VALUES('backupSchedule','false') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  await run("DELETE FROM files WHERE id=?", back);
  await until(() => !objects.has(object(back)), "delete");
  assert.equal([...objects.keys()].filter((k) => k.includes(`/.deleted/uploads/${back}.`)).length, 0);
  await run("DELETE FROM instance_settings WHERE key='backupSchedule'");
});

const attempts = async (key: string) => (await one<{ attempts: number; op: string }>("SELECT attempts,op FROM storage_queue WHERE key=?", key)) ?? null;
// The job of a key fails `times` times without the pauses between the tries.
async function failTimes(key: string, times: number) {
  for (let i = 0; i < times; i++) {
    const before = Number((await attempts(key))?.attempts ?? -1);
    await run("UPDATE storage_queue SET next_at=0 WHERE key=?", key);
    kickStorage();
    await until(async () => Number((await attempts(key))?.attempts ?? Infinity) > before, `attempt ${i + 1}`);
    if (!(await attempts(key))) return;
  }
}

test("a file that is here is never given up, however long the bucket is away", async () => {
  const fid = id();
  failing.add(fid);
  writeFileSync(join(uploads, fid), "bleibt");
  await run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,?,?,?,?)", fid, page, "d", "text/plain", 6);
  await until(async () => Number((await attempts(fid))?.attempts) > 0, "first failure");
  await failTimes(fid, 14);
  assert.ok(Number((await attempts(fid))!.attempts) >= 15, "still queued after the twelfth failure");
  const state = await storageStatus();
  assert.deepEqual([state.enabled && state.pending, state.enabled && state.failing], [1, true]);
  // Tried hourly.
  const next = Number((await one<{ next_at: number }>("SELECT next_at FROM storage_queue WHERE key=?", fid))!.next_at);
  assert.ok(next > Date.now() + 3_500_000 && next <= Date.now() + 3_600_000);
  failing.delete(fid);
  await run("UPDATE storage_queue SET next_at=0 WHERE key=?", fid);
  kickStorage();
  await until(() => objects.has(object(fid)), "uploaded once the bucket is back");
  // Its deletion is not forgotten after some hours either.
  await until(async () => !(await attempts(fid)), "queue empty");
  failing.add(fid);
  await run("DELETE FROM files WHERE id=?", fid);
  await until(async () => Number((await attempts(fid))?.attempts) > 0, "deletion failed");
  await failTimes(fid, 14);
  assert.equal((await attempts(fid))!.op, "delete");
  failing.delete(fid);
  await run("UPDATE storage_queue SET next_at=0 WHERE key=?", fid);
  kickStorage();
  await until(() => !objects.has(object(fid)), "deleted once the bucket is back");
});

test("a file that is missing here is given up after its tries", async () => {
  const fid = id();
  await run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,?,?,?,?)", fid, page, "e", "text/plain", 1);
  await until(async () => Number((await attempts(fid))?.attempts) > 0, "first failure");
  await failTimes(fid, 12);
  assert.equal(await attempts(fid), null);
  await run("DELETE FROM files WHERE id=?", fid);
  await until(async () => !(await attempts(fid)), "queue empty");
});

test("files an earlier version forgot go up at the next start; those missing here are left to the bucket", async () => {
  const forgotten = await addFile("vergessen"),
    remote = await addFile("nur im Bucket"),
    fine = await addFile("gesichert");
  await until(async () => (await one<{ n: number }>("SELECT count(*) n FROM storage_queue"))!.n === 0, "queue empty");
  objects.delete(object(forgotten));
  rmSync(join(uploads, remote));
  await run("DELETE FROM storage_sealed WHERE key IN (?,?)", forgotten, remote);
  requests.length = 0;
  assert.equal(await queueUnmirrored(), 1);
  await until(() => objects.has(object(forgotten)), "upload");
  await until(async () => !(await attempts(forgotten)), "queue empty");
  assert.ok(!requests.some((r) => r.includes(remote) || r.includes(fine)));
  assert.equal(await queueUnmirrored(), 0, "nothing left to queue");
  assert.equal(await ensureLocal(remote), true);
});

test("large files under way do not hold up the small ones that come after them", async () => {
  let go = () => {};
  const gate = new Promise<void>((resolve) => (go = resolve));
  // More of them than loops.
  const large = Array.from({ length: 10 }, () => id());
  for (const key of large) {
    held.set(key, gate);
    writeFileSync(join(uploads, key), Buffer.alloc(SINGLE_PUT_BYTES + 5, 7));
    await run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,?,?,?,?)", key, page, "film.mp4", "video/mp4", SINGLE_PUT_BYTES + 5);
  }
  await until(async () => (await one<{ n: number }>("SELECT count(*) n FROM storage_queue WHERE next_at>0"))!.n === large.length, "all taken from the queue");
  const small = await addFile("klein");
  await until(() => objects.has(object(small)), "the small file passes");
  assert.ok(!large.some((key) => objects.has(object(key))));
  // A backup does not wait for all of them.
  const copy = join(dir, "copy.sqlite");
  writeFileSync(copy, Buffer.alloc(SINGLE_PUT_BYTES + 5, 1));
  const backup = putObject(storageConfig()!, "copy.sqlite", copy, undefined, { folder: "backups", sealed: false }).then(() => large.filter((key) => objects.has(object(key))).length);
  go();
  held.clear();
  const passed = await backup;
  assert.ok(passed <= 4, `after ${passed} of ${large.length} large files`);
  await until(() => large.every((key) => objects.get(object(key))?.length === SINGLE_PUT_BYTES + 5), "the large ones follow");
  await until(async () => (await one<{ n: number }>("SELECT count(*) n FROM storage_queue"))!.n === 0, "queue empty");
});

test("a file deleted while it goes up does not stay in the bucket", async () => {
  let go = () => {};
  const fid = id();
  held.set(fid, new Promise<void>((resolve) => (go = resolve)));
  writeFileSync(join(uploads, fid), "gleich wieder weg");
  await run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,?,?,?,?)", fid, page, "f", "text/plain", 17);
  await until(async () => Number((await one<{ next_at: number }>("SELECT next_at FROM storage_queue WHERE key=?", fid))?.next_at) > 0, "claimed");
  await run("DELETE FROM files WHERE id=?", fid);
  await new Promise((r) => setTimeout(r, 60));
  held.delete(fid);
  go();
  await until(() => requests.includes(`PUT ${object(fid)}`), "the upload arrives");
  await new Promise((r) => setTimeout(r, 60));
  await until(async () => !(await attempts(fid)), "queue empty");
  assert.ok(!objects.has(object(fid)));
  assert.equal(await one("SELECT 1 FROM storage_sealed WHERE key=?", fid), undefined);
});
