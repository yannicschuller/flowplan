// Deleting a page for good (#944): its files that other pages still show –
// in a document, a record's document or on a whiteboard – stay and belong
// to a page that uses them; only unused ones are deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

const dir = mkdtempSync(join(tmpdir(), "flowplan-purge-used-files-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "owner@example.test");
const owner: Identity = { id: uid, name: "Owner", email: "owner@example.test", disabled: 0, created_at: "", groups: [], isAdmin: false };
const wid = await createWorkspace(owner.id, "Purge");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(input: Input) => (await command(owner, input)) as Record<string, unknown>;
const page = async (title: string, kind = "document") => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title, kind })).id;
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
async function file(pageId: string, name: string) {
  const fid = id();
  writeFileSync(join(uploads, fid), `bytes of ${name}`);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, name, "image/png", 20, owner.id);
  return fid;
}
const owningPage = async (fid: string) => (await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", fid))?.page_id;
const until = async (check: () => boolean, label: string) => {
  for (let i = 0; i < 250; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`timed out: ${label}`);
};

test("purging a page keeps its files other pages, records and boards still show, and deletes the rest", async () => {
  const source = await page("Quelle"),
    child = await page("Unterseite"),
    copy = await page("Kopie"),
    table = await page("Tabelle", "database"),
    board = await page("Tafel", "whiteboard");
  const inCopy = await file(source, "kopiert.png"),
    inRecord = await file(source, "eintrag.png"),
    onBoard = await file(source, "tafel.png"),
    onlyHere = await file(source, "nur-hier.png"),
    inSibling = await file(child, "geschwister.png");
  // The source page shows all of its images itself.
  await run(
    "UPDATE documents SET html=? WHERE page_id=?",
    [inCopy, inRecord, onBoard, onlyHere].map((f) => `<p><img src="/api/files/${f}"></p>`).join(""),
    source,
  );
  // Another page shows one by its address (e.g. copied with read_page → create_page).
  await run("UPDATE documents SET html=? WHERE page_id=?", `<p><img src="/api/files/${inCopy}"></p>`, copy);
  // A record's document another.
  const row = createdResult(await act({ action: "row.create", pageId: table, cells: { title: "Eintrag" } }));
  await run(
    "INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)",
    row.id,
    new Uint8Array(),
    `<img src="/api/files/${inRecord}">`,
    "1",
  );
  // A whiteboard the third.
  const boardDoc = new Y.Doc();
  const item = new Y.Map<unknown>();
  item.set("type", "image");
  item.set("src", `/api/files/${onBoard}`);
  boardDoc.getMap("items").set("i1", item);
  await run(
    "INSERT INTO whiteboards(page_id,state,generation) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET state=excluded.state,generation=excluded.generation",
    board,
    Y.encodeStateAsUpdate(boardDoc),
    "1",
  );
  // A page purged together with the source does not keep a file alive.
  await run("UPDATE documents SET html=? WHERE page_id=?", `<p><img src="/api/files/${inSibling}"></p><p><img src="/api/files/${onlyHere}"></p>`, child);
  await run("UPDATE pages SET parent_id=? WHERE id=?", source, child);

  await act({ action: "page.delete", pageId: source });
  await act({ action: "page.purge", pageId: source });

  assert.equal(await one("SELECT 1 FROM pages WHERE id=?", source), undefined);
  assert.equal(await owningPage(inCopy), copy);
  assert.equal(await owningPage(inRecord), table);
  assert.equal(await owningPage(onBoard), board);
  for (const kept of [inCopy, inRecord, onBoard]) {
    assert.equal(await one("SELECT 1 FROM pending_file_deletions WHERE id=?", kept), undefined);
    assert.ok(existsSync(join(uploads, kept)), "upload kept");
  }
  // Unused (or used only on purged pages): gone, upload included.
  for (const gone of [onlyHere, inSibling]) {
    assert.equal(await owningPage(gone), undefined);
    await until(() => !existsSync(join(uploads, gone)), "upload removed");
  }
});

test("a file used only by a page in the trash stays with that page; emptying the trash then deletes it", async () => {
  const source = await page("Alt"),
    trashed = await page("Auch weg");
  const fid = await file(source, "bild.png");
  await run("UPDATE documents SET html=? WHERE page_id=?", `<p><img src="/api/files/${fid}"></p>`, trashed);
  await act({ action: "page.delete", pageId: trashed });
  await act({ action: "page.delete", pageId: source });
  await act({ action: "page.purge", pageId: source });
  assert.equal(await owningPage(fid), trashed);
  await act({ action: "trash.empty", workspaceId: wid });
  assert.equal(await owningPage(fid), undefined);
  await until(() => !existsSync(join(uploads, fid)), "upload removed");
});
