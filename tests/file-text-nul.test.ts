// Extracted file text with NUL characters (modules/files/file-text.ts,
// extractPendingFileTexts): PostgreSQL's text rejects them ("invalid byte
// sequence for encoding UTF8: 0x00"), which used to stop the round before
// the file got a file_texts row – picked first again every round, so no
// file after it was ever read. The text is stored without them, and a file
// whose text cannot be stored is marked failed instead of blocking the queue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { sqliteOnly } from "./helpers/backend";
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
