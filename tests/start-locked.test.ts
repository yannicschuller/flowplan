// Another process (Litestream, a second server process) holds SQLite's write
// lock while this one opens the database: the migrations fail, and with them
// what follows. It must be made up for once the lock is gone, or uploads
// never reach the bucket and the data steps never run until a restart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
const dir = mkdtempSync(join(tmpdir(), "flowplan-start-locked-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.S3_ENDPOINT = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
process.env.S3_BUCKET = "bucket";
process.env.S3_ACCESS_KEY_ID = "key";
process.env.S3_SECRET_ACCESS_KEY = "secret";

const { reopenDatabase, run, id, one } = await import("../lib/db");
const { openingState } = await import("../lib/db-driver");
const { uploadPath } = await import("../lib/storage");
const until = async (check: () => boolean | Promise<boolean>, label: string) => {
  for (let i = 0; i < 1000; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`timed out: ${label}`);
};

test("the write lock is held while the database opens: the opening is made up for", { skip: !!process.env.DATABASE_URL }, async (t) => {
  await one("SELECT 1");
  assert.equal(openingState().state, "done");
  const step = (await one<{ name: string }>("SELECT name FROM data_migrations LIMIT 1"))!.name;
  await run("DELETE FROM data_migrations WHERE name=?", step);

  // No waiting for the lock: the holder lives in this process.
  const exec = DatabaseSync.prototype.exec;
  t.mock.method(DatabaseSync.prototype, "exec", function (this: DatabaseSync, text: string) {
    return exec.call(this, text.replace(/busy_timeout=\d+/g, "busy_timeout=20"));
  });
  const errors = t.mock.method(console, "error", () => {});
  const other = new DatabaseSync(join(dir, "flowplan.sqlite"));
  other.exec("BEGIN IMMEDIATE");
  await assert.rejects(reopenDatabase(), /database is locked/);
  await assert.rejects(one("SELECT 1"), /database is locked/);
  assert.equal(openingState().state, "failed");
  other.exec("COMMIT");
  other.close();

  // Nothing but the time that passes.
  await until(() => openingState().state === "done", "the opening steps");
  assert.ok(await one("SELECT 1 FROM data_migrations WHERE name=?", step), "the data step ran");
  assert.ok(errors.mock.calls.some((call) => call.arguments[0] === "Database: opening steps failed"));

  mkdirSync(join(dir, "uploads"), { recursive: true });
  const file = id();
  writeFileSync(uploadPath(file), "content");
  await run("INSERT INTO files(id,name,mime,size) VALUES(?,?,?,?)", file, "a.txt", "text/plain", 7);
  await until(() => stored.some((url) => url.endsWith(file)), "the upload");
});
