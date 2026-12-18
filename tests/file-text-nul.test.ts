// Extracted file text with NUL characters (modules/files/file-text.ts,
// extractPendingFileTexts): PostgreSQL's text rejects them ("invalid byte
// sequence for encoding UTF8: 0x00"), which used to stop the round before
// the file got a file_texts row – picked first again every round, so no
// file after it was ever read. The text is stored without them, and a file
// whose text cannot be stored is marked failed instead of blocking the queue.
// A failure of the moment (a lock or busy timeout, a lost connection) stores
// nothing: the next round reads the file again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { onPostgres, sqliteOnly } from "./helpers/backend";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-file-text-nul-"));
const { writeZip } = await import("../modules/import-export/archive");
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { extractPendingFileTexts } = await import("../modules/files/file-text");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Nul", "nul@example.test");
const owner: Identity = { id: uid, name: "Nul", email: "nul@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Nul");
const page = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: (await bootstrap(owner, wid)).spaces[0].id, title: "Ablage" })).id;
const dir = join(process.env.FLOWPLAN_DATA_DIR!, "uploads");
mkdirSync(dir, { recursive: true });
// A Word file whose text is `text` (officeText() keeps NUL characters).
async function docx(name: string, text: string) {
  const fid = id();
  const data = await writeZip(new Map([["word/document.xml", Buffer.from(`<w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`)]]));
  writeFileSync(join(dir, fid), data);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, name, "application/octet-stream", data.length, owner.id);
  return fid;
}
const stored = async (fid: string) => await one<{ text: string; status: string }>("SELECT text,status FROM file_texts WHERE file_id=?", fid);

test("text with NUL characters is stored without them, and the next file is read", async () => {
  const nul = await docx("nul.docx", "H\u0000a&#0;llo");
  const next = await docx("next.docx", "Weiter");
  await extractPendingFileTexts();
  assert.deepEqual({ ...(await stored(nul)) }, { text: "Hallo", status: "ok" });
  assert.deepEqual({ ...(await stored(next)) }, { text: "Weiter", status: "ok" });
});

test("a file whose text cannot be stored is marked failed, the files after it are read", { skip: sqliteOnly }, async () => {
  await run("CREATE TRIGGER file_text_refused BEFORE INSERT ON file_texts WHEN NEW.text LIKE '%Kaputt%' BEGIN SELECT RAISE(ABORT, 'refused'); END");
  try {
    const broken = await docx("broken.docx", "Kaputt");
    const after = await docx("after.docx", "Danach");
    await extractPendingFileTexts();
    assert.deepEqual({ ...(await stored(broken)) }, { text: "", status: "error" });
    assert.deepEqual({ ...(await stored(after)) }, { text: "Danach", status: "ok" });
    assert.equal(await extractPendingFileTexts(), 0);
  } finally {
    await run("DROP TRIGGER file_text_refused");
  }
});

// Storing the text fails once with a lock timeout, as when another
// connection holds the table (SQLite: SQLITE_BUSY after busy_timeout;
// PostgreSQL: lock_not_available after lock_timeout).
async function lockedOnce() {
  if (onPostgres) {
    await run("CREATE SEQUENCE file_text_locked");
    await run(`CREATE FUNCTION file_text_locked() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.text LIKE '%Gesperrt%' AND nextval('file_text_locked') = 1 THEN
          RAISE EXCEPTION 'canceling statement due to lock timeout' USING ERRCODE = '55P03';
        END IF;
        RETURN NEW;
      END $$`);
    await run("CREATE TRIGGER file_text_locked BEFORE INSERT ON file_texts FOR EACH ROW EXECUTE FUNCTION file_text_locked()");
    return async () => {
      await run("DROP TRIGGER file_text_locked ON file_texts");
      await run("DROP FUNCTION file_text_locked()");
      await run("DROP SEQUENCE file_text_locked");
    };
  }
  const sqlite: typeof globalThis & { flowplanDb?: import("node:sqlite").DatabaseSync } = globalThis;
  let calls = 0;
  sqlite.flowplanDb!.function("file_text_locked", () => {
    if (calls++ > 0) return 0;
    throw Object.assign(new Error("database is locked"), { errcode: 5 });
  });
  await run("CREATE TRIGGER file_text_locked BEFORE INSERT ON file_texts WHEN NEW.text LIKE '%Gesperrt%' AND file_text_locked() BEGIN SELECT 1; END");
  return async () => await run("DROP TRIGGER file_text_locked");
}

test("a lock timeout while storing leaves no row: the next round reads the file again", async () => {
  const unlock = await lockedOnce();
  try {
    const locked = await docx("locked.docx", "Gesperrt");
    await assert.rejects(extractPendingFileTexts(), /lock/);
    assert.ok(!(await stored(locked)), "nothing stored");
    await extractPendingFileTexts();
    assert.deepEqual({ ...(await stored(locked)) }, { text: "Gesperrt", status: "ok" });
  } finally {
    await unlock();
  }
});

test("failures of the moment, told from failures of what is written", async () => {
  const { transientFailure } = await import("../modules/platform/db-driver");
  for (const error of [
    { errcode: 5 }, // SQLITE_BUSY
    { errcode: 6 }, // SQLITE_LOCKED
    { errcode: 517 }, // SQLITE_BUSY_SNAPSHOT
    { errcode: 13 }, // SQLITE_FULL (disk full for the moment)
    { code: "55P03" }, // lock_not_available (lock_timeout)
    { code: "57014" }, // query_canceled (statement_timeout)
    { code: "40001" }, // serialization_failure
    { code: "40P01" }, // deadlock_detected
    { code: "53100" }, // disk_full
    { code: "53200" }, // out_of_memory
    { code: "53300" }, // too_many_connections
    { code: "08006" }, // connection_failure
    { code: "57P01" }, // admin_shutdown
    { code: "25006" }, // read_only_sql_transaction (after a failover)
    { code: "ECONNRESET" },
    new Error("Connection terminated unexpectedly"),
  ])
    assert.equal(transientFailure(error), true, JSON.stringify(error) || String(error));
  for (const error of [
    { code: "22021" }, // invalid byte sequence for encoding
    { code: "22P05" }, // untranslatable character
    { code: "54000" }, // program_limit_exceeded (text too large)
    { code: "23505" },
    { errcode: 18 }, // SQLITE_TOOBIG
    { errcode: 1811 }, // SQLITE_CONSTRAINT_TRIGGER
    new Error("refused"),
    undefined,
  ])
    assert.equal(transientFailure(error), false, JSON.stringify(error) || String(error));
});
