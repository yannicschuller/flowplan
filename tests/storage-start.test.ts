// The object storage's triggers stay in the SQLite file, the function they
// call belongs to the connection. It must be there however the setup after
// the opening ends: without it every upload, import and deletion failed
// with "no such function: storage_kick" until the next restart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const stored: string[] = [];
const server = createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    if (req.method === "PUT") stored.push(req.url || "");
    res.writeHead(200).end();
  });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
server.unref();
const dir = mkdtempSync(join(tmpdir(), "flowplan-storage-start-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.S3_ENDPOINT = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
process.env.S3_BUCKET = "bucket";
process.env.S3_ACCESS_KEY_ID = "key";
process.env.S3_SECRET_ACCESS_KEY = "secret";

const { db, reopenDatabase, run, id, one } = await import("../lib/db");
const { uploadPath } = await import("../lib/storage");
const triggers = () => one<{ n: number }>("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'storage_%'");
const until = async (check: () => boolean | Promise<boolean>, label: string) => {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`timed out: ${label}`);
};

test("a database locked while it opens: files are stored and uploaded all the same", { skip: !!process.env.DATABASE_URL }, async () => {
  await one("SELECT 1");
  await until(async () => Number((await triggers())!.n) === 5, "the triggers of the first start");
  // A file whose deletion was left over, so the cleanup of the start writes.
  await run("INSERT INTO pending_file_deletions(id) VALUES(?)", id());

  // Another process (Litestream, a second server process) holds the write
  // lock when the setup after the opening writes.
  await reopenDatabase();
  db().exec("PRAGMA busy_timeout=0");
  const other = new DatabaseSync(join(dir, "flowplan.sqlite"));
  other.exec("BEGIN IMMEDIATE");
  await new Promise((r) => setTimeout(r, 300));
  other.exec("COMMIT");
  other.close();
  db().exec("PRAGMA busy_timeout=5000");

  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(join(dir, "uploads"), { recursive: true });
  const file = id();
  writeFileSync(uploadPath(file), "content");
  await run("INSERT INTO files(id,name,mime,size) VALUES(?,?,?,?)", file, "a.txt", "text/plain", 7);
  // The setup is tried again, so the file also reaches the bucket.
  await until(() => stored.some((url) => url.endsWith(file)), "the upload");
});
