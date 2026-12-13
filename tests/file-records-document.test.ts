// Files dropped onto a database view or picked with Import → "Dateien (je
// ein Eintrag)" (#905/#931, POST /api/upload purpose "record") become
// records whose document shows the file too (#949), as a file page moved
// into a database does (#930): a picture as an image, a PDF as its card,
// other files (a zip) in the Files property only. One stored file, two
// references: counted once against the quota. "Rückgängig" (rows.bulk
// delete, modules/app-shell/ui/workspace-app.tsx) still removes the records.
import { test } from "node:test";
import { createdResult } from "./helpers/created-result";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity, Row } from "../modules/shared/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-file-records-doc-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.FLOWPLAN_OCR = "0";
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { acceptUpload } = await import("../modules/databases/upload-request");
const { replaceRowDocument } = await import("../modules/document-model/row-document");
const { workspaceBytes } = await import("../modules/instance/workspace-quota");
const { shownBlockOf } = await import("../modules/databases/file-records");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await person("anna");
const wid = await createWorkspace(anna.id, "Dropped");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(b: Input) => command(anna, { workspaceId: wid, ...b });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const zip = Buffer.from("PK\u0005\u0006" + "\0".repeat(18), "latin1");
const database = async (title: string) => {
  const db = createdResult(await act({ action: "page.create", spaceId: sid, title, kind: "database", databaseKind: "empty" })).id;
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "files0", name: "Files", type: "files" },
  ];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  return db;
};
const form = (map: Record<string, string>) => ({ get: (k: string) => map[k], has: (k: string) => k in map });
const dropped = async (db: string, name: string, type: string, bytes: Buffer) => {
  mkdirSync(join(dir, "uploads"), { recursive: true });
  const path = join(dir, "uploads", `incoming-${randomUUID()}`);
  writeFileSync(path, bytes);
  const result = await acceptUpload(anna, form({ purpose: "record", pageId: db }), { name, type, path, size: bytes.length, head: bytes.subarray(0, 64) });
  assert.ok("record" in result && result.record);
  return result;
};
const documentOf = async (rid: string) => String((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rid))?.html ?? "");
const cellsOf = async (rid: string): Promise<Row["cells"]> => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const refs = (html: string) => [...html.matchAll(/\/api\/files\/([0-9a-f-]{36})/g)].map((m) => m[1]);

test("a dropped picture: the record's document shows it, the same file, counted once", async () => {
  const db = await database("Photos");
  const before = await workspaceBytes(wid);
  const made = await dropped(db, "Lighthouse.png", "image/png", png);
  const rid = made.record.rowId;
  assert.deepEqual((await cellsOf(rid)).files0, [made.url]);
  const html = await documentOf(rid);
  assert.match(html, new RegExp(`<img[^>]+src="/api/files/${made.id}"`), html);
  assert.deepEqual(refs(html), [made.id], "the picture once, the same file id");
  // The record's text (search, list) holds it too.
  assert.match(String((await one<{ content: string }>("SELECT content FROM rows WHERE id=?", rid))!.content), new RegExp(made.id));
  // One stored file, its bytes counted once.
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=?", db))!.n, 1);
  assert.equal((await workspaceBytes(wid)) - before, png.length);
});

test("a PDF gets its card, a zip stays in the Files property only", async () => {
  const db = await database("Inbox");
  const offer = await dropped(db, "Offer.pdf", "application/pdf", pdf);
  const card = await documentOf(offer.record.rowId);
  assert.deepEqual([...new Set(refs(card))], [offer.id]);
  assert.match(card, new RegExp(`<div data-pdf="/api/files/${offer.id}"[^>]*class="pdf-block"`), card);
  const data = await dropped(db, "Data.zip", "application/zip", zip);
  assert.deepEqual(refs(await documentOf(data.record.rowId)), []);
  assert.deepEqual((await cellsOf(data.record.rowId)).files0, [data.url]);
});

test("the default record template's text stays below the picture", async () => {
  const db = await database("Templated");
  const source = createdResult(await act({ action: "row.create", pageId: db, templateId: null, cells: { title: "Template" } })).id;
  await replaceRowDocument(source, "<h2>Notes</h2><p>Where and when?</p>", anna.id);
  const template = createdResult(await act({ action: "row.template.save", pageId: db, rowId: source, name: "Photo" })).id;
  await act({ action: "row.template.default", pageId: db, templateId: template, enabled: true });
  const made = await dropped(db, "Dunes.png", "image/png", png);
  const html = await documentOf(made.record.rowId);
  const image = html.indexOf(`/api/files/${made.id}`);
  assert.ok(image >= 0, html);
  assert.ok(image < html.indexOf("Notes") && html.indexOf("Notes") < html.indexOf("Where and when?"), html);
});

test("undo of the drop (rows.bulk delete) removes the records as before", async () => {
  const db = await database("Undo");
  const a = await dropped(db, "A.png", "image/png", png);
  const b = await dropped(db, "B.pdf", "application/pdf", pdf);
  const rows = [a, b].map((m) => ({ id: m.record.rowId, version: 1 }));
  await act({ action: "rows.bulk", pageId: db, operation: "delete", rows });
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", db))!.n, 0);
});

test("shownBlockOf: a picture or a media card, nothing for other files", () => {
  const fid = id();
  assert.equal(shownBlockOf({ id: fid, name: "a.png", mime: "image/png" })?.type, "image");
  assert.equal(shownBlockOf({ id: fid, name: "a.pdf", mime: "application/pdf" })?.attrs?.kind, "pdf");
  assert.equal(shownBlockOf({ id: fid, name: "a.mp4", mime: "video/mp4" })?.attrs?.kind, "video");
  assert.equal(shownBlockOf({ id: fid, name: "a.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })?.attrs?.kind, "office");
  assert.equal(shownBlockOf({ id: fid, name: "a.zip", mime: "application/zip" }), null);
});
