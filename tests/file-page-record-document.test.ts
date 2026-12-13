// A file page moved into a database (#930, modules/databases/page-to-record.ts): the file
// goes into a Files property, and the block the page showed it with – a
// picture, a PDF card – also opens the record's document. Both refer to the
// same stored file (same id, no copy, no second upload), so storage, the
// media library's "used", the trash and "Turn into page" see one file.
import { test } from "node:test";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row } from "../modules/shared/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-file-record-doc-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.FLOWPLAN_OCR = "0";
const { all, id, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const F = await import("../modules/databases/file-pages");
const { pageToRecordPlan, shownFileBlock } = await import("../modules/databases/page-to-record");
const { usedFileIds } = await import("../modules/workspaces/file-usage");
const { replaceRowDocument } = await import("../modules/document-model/row-document");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await person("anna");
const wid = await createWorkspace(anna.id, "Pictures");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
function assertReply<S extends z.ZodObject>(result: Awaited<ReturnType<typeof command>>, schema: S): asserts result is z.input<S> {
  schema.parse(result);
}
const act = async <Input extends { action: string }>(b: Input) => command(anna, { workspaceId: wid, ...b });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const database = async (title: string) => {
  const db = createdResult(await act({ action: "page.create", spaceId: sid, title, kind: "database", databaseKind: "empty" })).id;
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "files0", name: "Files", type: "files" },
  ];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  return db;
};
const filePage = async (name: string, mime: string, content: Buffer) => {
  const place = await F.filePagePlace(anna, { spaceId: sid });
  const fileId = id();
  const made = await F.createFilePage(anna, place, { id: fileId, name, mime, content });
  return { pageId: made.pageId, fileId };
};
function recordId(result: Awaited<ReturnType<typeof command>>) {
  assertReply(result, z.object({ rowId: z.string() }));
  return result.rowId;
}
const documentOf = async (rid: string) => String((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rid))?.html ?? "");
const cellsOf = async (rid: string): Promise<Row["cells"]> => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
// Every stored file of the workspace and their bytes: what storage counts.
const stored = async () =>
  (async (row) => ({ n: Number(row!.n), bytes: Number(row!.bytes) }))(
    await one<{ n: number; bytes: number }>("SELECT COUNT(*) n,COALESCE(SUM(f.size),0) bytes FROM files f JOIN pages p ON p.id=f.page_id WHERE p.workspace_id=?", wid),
  );
const refs = (html: string) => [...html.matchAll(/\/api\/files\/([0-9a-f-]{36})/g)].map((m) => m[1]);

test("a picture page: the record's document shows the same picture, one stored file", async () => {
  const db = await database("Photos");
  const { pageId, fileId } = await filePage("Lighthouse.png", "image/png", png);
  const plan = await pageToRecordPlan(anna, pageId);
  assert.equal(plan.mode, "file");
  assert.equal(plan.file?.shown, true);
  assert.equal("block" in plan, false, "the block stays on the server");
  const before = await stored();
  const moved = await act({ action: "page.toRecord", pageId, databaseId: db });
  const rid = recordId(moved);
  assert.deepEqual((await cellsOf(rid)).files0, [`/api/files/${fileId}`]);
  const html = await documentOf(rid);
  assert.match(html, new RegExp(`<img[^>]+src="/api/files/${fileId}"`));
  assert.deepEqual(refs(html), [fileId], "the picture once, the same file id");
  // The record's text for search and the list holds it too.
  assert.match(String((await one<{ content: string }>("SELECT content FROM rows WHERE id=?", rid))!.content), new RegExp(fileId));
  // No copy, no second upload: the same files and bytes, now the database's.
  assert.deepEqual(await stored(), before);
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", fileId))!.page_id, db);
});

test("several pages at once: each picture in its record's document; a PDF as its card; another file stays in the property only", async () => {
  const db = await database("Inbox");
  const a = await filePage("Harbour.png", "image/png", png);
  const b = await filePage("Offer.pdf", "application/pdf", pdf);
  const c = await filePage("Data.zip", "application/zip", Buffer.from("PK\u0005\u0006" + "\0".repeat(18)));
  const plan = await act({ action: "pages.toRecordsPlan", pageIds: [a.pageId, b.pageId, c.pageId] });
  assertReply(plan, z.object({ pages: z.array(z.object({ mode: z.string(), file: z.object({ shown: z.boolean() }).nullable() })) }));
  assert.deepEqual(
    plan.pages.map((p) => [p.mode, p.file?.shown]),
    [
      ["file", true],
      ["file", true],
      ["file", false],
    ],
  );
  const before = await stored();
  const moved = await act({ action: "pages.toRecords", pageIds: [a.pageId, b.pageId, c.pageId], databaseId: db });
  assertReply(moved, z.object({ records: z.array(z.object({ pageId: z.string(), rowId: z.string() })) }));
  const row = (pageId: string) => moved.records.find((r) => r.pageId === pageId)!.rowId;
  const picture = await documentOf(row(a.pageId));
  assert.match(picture, new RegExp(`<img[^>]+src="/api/files/${a.fileId}"`));
  // The PDF keeps the card the page showed it with (the editor's PDF block).
  const card = await documentOf(row(b.pageId));
  assert.deepEqual([...new Set(refs(card))], [b.fileId]);
  assert.match(card, new RegExp(`<div data-pdf="/api/files/${b.fileId}"[^>]*class="pdf-block"`), card);
  // A file the page showed only as a link: the Files property is that link.
  assert.deepEqual(refs(await documentOf(row(c.pageId))), []);
  assert.deepEqual((await cellsOf(row(c.pageId))).files0, [`/api/files/${c.fileId}`]);
  assert.deepEqual(await stored(), before);
});

test("the record template's text stays below the picture", async () => {
  const db = await database("Templated");
  const source = createdResult(await act({ action: "row.create", pageId: db, templateId: null, cells: { title: "Template" } })).id;
  await replaceRowDocument(source, "<h2>Notes</h2><p>Where and when?</p>", anna.id);
  const template = createdResult(await act({ action: "row.template.save", pageId: db, rowId: source, name: "Photo" })).id;
  await act({ action: "row.template.default", pageId: db, templateId: template, enabled: true });
  const { pageId, fileId } = await filePage("Dunes.png", "image/png", png);
  const rid = recordId(await act({ action: "page.toRecord", pageId, databaseId: db }));
  const html = await documentOf(rid);
  const image = html.indexOf(`/api/files/${fileId}`);
  assert.ok(image >= 0);
  assert.ok(image < html.indexOf("Notes") && html.indexOf("Notes") < html.indexOf("Where and when?"), html);
});

test("deleting, restoring and the trash see one file with two references", async () => {
  const db = await database("Trash");
  const { pageId, fileId } = await filePage("Forest.png", "image/png", png);
  const rid = recordId(await act({ action: "page.toRecord", pageId, databaseId: db }));
  assert.deepEqual([...(await usedFileIds(wid, [fileId]))], [fileId]);
  // The picture removed from the text: the Files property still uses the file.
  await replaceRowDocument(rid, "<p></p>", anna.id);
  assert.deepEqual([...(await usedFileIds(wid, [fileId]))], [fileId]);
  await assert.rejects(act({ action: "file.delete", fileIds: [fileId], unusedOnly: true }), (e: { status: number }) => e.status === 409);
  await replaceRowDocument(rid, `<p></p><img src="/api/files/${fileId}">`, anna.id);
  // The record into the trash: the file stays (the record may come back),
  // still counted as used, not in the file trash.
  const before = await stored();
  await act({ action: "row.delete", pageId: db, rowId: rid });
  assert.deepEqual(await stored(), before);
  assert.deepEqual([...(await usedFileIds(wid, [fileId]))], [fileId]);
  assert.equal((await one<{ deleted_at: string | null }>("SELECT deleted_at FROM files WHERE id=?", fileId))!.deleted_at, null);
  // Back: picture and property as before.
  await act({ action: "row.trash.restore", pageId: db, trashId: rid });
  assert.deepEqual(refs(await documentOf(rid)), [fileId]);
  assert.deepEqual((await cellsOf(rid)).files0, [`/api/files/${fileId}`]);
});

test("turned back into a page: the picture once, one copy of the file", async () => {
  const db = await database("Back");
  const { pageId, fileId } = await filePage("Bridge.png", "image/png", png);
  const rid = recordId(await act({ action: "page.toRecord", pageId, databaseId: db }));
  for (const keepProperties of [false, true]) {
    const row = keepProperties ? recordId(await act({ action: "page.toRecord", pageId: (await filePage("Tower.png", "image/png", png)).pageId, databaseId: db })) : rid;
    const start = await stored();
    const page = createdResult(await act({ action: "record.toPage", pageId: db, rowId: row, spaceId: sid, parentId: null, keepProperties })).id;
    const html = String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page))!.html);
    const copies = await all<{ id: string }>("SELECT id FROM files WHERE page_id=?", page);
    assert.equal(copies.length, 1, "one copy for both references");
    assert.notEqual(copies[0].id, fileId);
    // One picture; with the properties kept, the Files property is a link to the same copy.
    assert.equal((html.match(/<img/g) || []).length, 1, html);
    assert.ok(refs(html).every((r) => r === copies[0].id));
    assert.equal((await stored()).n, start.n + 1);
  }
});

test("shownFileBlock: pictures and media cards, not links or text", () => {
  const url = `/api/files/${id()}`;
  assert.equal(shownFileBlock(F.filePageHtml({ url, name: "a.png", mime: "image/png" }))?.type, "image");
  assert.equal(shownFileBlock(F.filePageHtml({ url, name: "a.svg", mime: "image/svg+xml" }))?.type, "image");
  assert.equal(shownFileBlock(F.filePageHtml({ url, name: "a.pdf", mime: "application/pdf" }))?.type, "media");
  assert.equal(shownFileBlock(F.filePageHtml({ url, name: "a.zip", mime: "application/zip" })), null);
  assert.equal(shownFileBlock(`<p><img src="https://example.com/a.png"></p>`), null);
});
