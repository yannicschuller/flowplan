// A PDF only recognised by the import (#936): a single PDF or a ZIP holding
// only PDFs is recognised as a GoodNotes export, but with the source "auto"
// it becomes a file page per PDF – as a PDF dropped on the sidebar
// (modules/databases/file-pages.ts: the PDF's block and an empty line, titled by the file
// name) – unless pdfAs "notebook" asks for today's notebooks. The preview
// names the way used (pdfAs), so the import page can ask. GoodNotes chosen
// keeps notebooks without the question (tests/goodnotes-import.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-pdf-choice-"));
const { one, all, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap } = await import("../modules/api/api");
const { writeZip } = await import("../modules/import-export/archive");
const { importFromSource, detectSource, zipEntries } = await import("../modules/import-export/importers");
const { workspaceBytes } = await import("../modules/instance/workspace-quota");
const { filePageHtml } = await import("../modules/databases/file-pages");
const { htmlJson } = await import("../modules/document-model/document-server");
const { storedZip } = await import("../modules/import-export/stored-zip");
const { notebookSheets } = await import("../modules/notebooks/notebook");
const { setUserLimits } = await import("../modules/admin/user-limits");
const { englishMessage } = await import("../modules/i18n/i18n-errors");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "pdf-owner", "pdf-owner@example.test");
const owner: Identity = { id: uid, name: "pdf-owner", email: "pdf-owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "PDF");
const space = (await bootstrap(owner, wid)).spaces[0].id;

const A4: [number, number] = [595.28, 841.89];
async function pdf(pages = 1, padding = 0) {
  const doc = await PDFDocument.create();
  for (let n = 0; n < pages; n++) doc.addPage(A4);
  if (padding) doc.context.register(doc.context.stream(new Uint8Array(padding)));
  return Buffer.from(await doc.save());
}
type Row = { id: string; kind: string; parent_id: string | null; position: number };
const pagesNamed = async (title: string) =>
  await all<Row>("SELECT id,kind,parent_id,position FROM pages WHERE workspace_id=? AND title=? AND deleted_at IS NULL", wid, title);
const filesOf = async (pageId: string) =>
  await all<{ id: string; name: string; mime: string; size: number }>("SELECT id,name,mime,size FROM files WHERE page_id=?", pageId);
const htmlOf = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;

// A file page as the sidebar's upload makes it: the PDF block, an empty line.
async function assertFilePage(page: Row, bytes: Buffer, name: string) {
  assert.equal(page.kind, "document");
  const files = await filesOf(page.id);
  assert.equal(files.length, 1, "the PDF is stored once, with the page");
  assert.deepEqual([files[0].name, files[0].mime, Number(files[0].size)], [name, "application/pdf", bytes.length]);
  assert.deepEqual(htmlJson(await htmlOf(page.id)), htmlJson(filePageHtml({ url: `/api/files/${files[0].id}`, name, mime: "application/pdf" })));
  assert.equal(await notebookSheets(page.id).then((s) => s.length), 0);
}

test("a single PDF is still recognised as GoodNotes, but becomes a file page by default", async () => {
  const bytes = await pdf(3);
  assert.equal(detectSource("Bericht.pdf", bytes), "goodnotes");
  const preview = await importFromSource(owner, wid, space, { name: "Bericht.pdf", bytes }, { dryRun: true });
  assert.equal(preview.pdfAs, "file");
  assert.equal(preview.title, "Bericht");
  assert.equal(preview.pages, 1);
  assert.equal(preview.notebooks, undefined);
  assert.equal(preview.files, 1);
  assert.equal(preview.bytes, bytes.length);
  assert.deepEqual(preview.warnings, []);

  const before = await workspaceBytes(wid);
  const result = await importFromSource(owner, wid, space, { name: "Bericht.pdf", bytes });
  assert.equal(result.pdfAs, "file");
  const [page] = await pagesNamed("Bericht");
  assert.deepEqual(result.rootIds, [page.id]);
  await assertFilePage(page, bytes, "Bericht.pdf");
  // The quota counts the PDF once.
  assert.equal((await workspaceBytes(wid)) - before, bytes.length);
});

test("a single PDF asked to be a notebook: today's GoodNotes import", async () => {
  const bytes = await pdf(2);
  const preview = await importFromSource(owner, wid, space, { name: "Skizzen.pdf", bytes }, { dryRun: true, pdfAs: "notebook" });
  assert.equal(preview.pdfAs, "notebook");
  assert.equal(preview.notebooks, 1);
  assert.equal(preview.sheets, 2);
  assert.equal(preview.pages, 0);
  const before = await workspaceBytes(wid);
  await importFromSource(owner, wid, space, { name: "Skizzen.pdf", bytes }, { pdfAs: "notebook" });
  const [notebook] = await pagesNamed("Skizzen");
  assert.equal(notebook.kind, "notebook");
  assert.equal((await notebookSheets(notebook.id)).length, 2);
  assert.equal((await filesOf(notebook.id)).length, 1);
  assert.equal((await workspaceBytes(wid)) - before, bytes.length);
});

test("a ZIP of PDFs: one file page per PDF, folders as parent pages, natural order; or notebooks when asked", async () => {
  const two = await pdf(1);
  const ten = await pdf(2);
  const top = await pdf(1);
  const bytes = await writeZip(
    new Map([
      ["Scans/Rechnungen/Rechnung 10.pdf", ten],
      ["Scans/Rechnungen/Rechnung 2.pdf", two],
      ["Scans/Vertrag.pdf", top],
      ["Scans/notiz.txt", Buffer.from("x")],
    ]),
  );
  assert.equal(detectSource("Scans.zip", bytes, await zipEntries(bytes)), "goodnotes");
  const preview = await importFromSource(owner, wid, space, { name: "Scans.zip", bytes }, { dryRun: true });
  assert.equal(preview.pdfAs, "file");
  assert.equal(preview.pages, 3);
  assert.equal(preview.folders, 1);
  assert.equal(preview.files, 3);
  assert.equal(preview.bytes, two.length + ten.length + top.length);
  assert.deepEqual(preview.warnings.map(englishMessage), ["Files that are not PDFs are skipped."]);

  const before = await workspaceBytes(wid);
  await importFromSource(owner, wid, space, { name: "Scans.zip", bytes });
  const [folder] = await pagesNamed("Rechnungen");
  assert.equal(folder.kind, "document");
  const [p2] = await pagesNamed("Rechnung 2");
  const [p10] = await pagesNamed("Rechnung 10");
  assert.equal(p2.parent_id, folder.id);
  assert.equal(p10.parent_id, folder.id);
  assert.ok(p2.position < p10.position, "Rechnung 2 comes before Rechnung 10");
  await assertFilePage(p2, two, "Rechnung 2.pdf");
  await assertFilePage(p10, ten, "Rechnung 10.pdf");
  await assertFilePage((await pagesNamed("Vertrag"))[0], top, "Vertrag.pdf");
  assert.equal((await pagesNamed("Vertrag"))[0].parent_id, null);
  assert.equal((await workspaceBytes(wid)) - before, two.length + ten.length + top.length);

  // The same ZIP as notebooks.
  const notebooks = await importFromSource(owner, wid, space, { name: "Hefte.zip", bytes }, { dryRun: true, pdfAs: "notebook" });
  assert.equal(notebooks.pdfAs, "notebook");
  assert.equal(notebooks.notebooks, 3);
  assert.equal(notebooks.sheets, 4);
  assert.equal(notebooks.pages, 0);
});

test("GoodNotes chosen keeps notebooks without the question", async () => {
  const bytes = await writeZip(new Map([["a.pdf", await pdf(1)], ["b.pdf", await pdf(1)]]));
  for (const pdfAs of [undefined, "file", "notebook"] as const) {
    const preview = await importFromSource(owner, wid, space, { name: "Hefte.zip", bytes }, { dryRun: true, source: "goodnotes", ...(!!pdfAs && { pdfAs }) });
    assert.equal(preview.pdfAs, undefined);
    assert.equal(preview.notebooks, 2);
  }
  const single = await importFromSource(owner, wid, space, { name: "Heft.pdf", bytes: await pdf(1) }, { dryRun: true, source: "goodnotes" });
  assert.equal(single.pdfAs, undefined);
  assert.equal(single.notebooks, 1);
});

test("file pages keep the largest upload of the person: a larger PDF is skipped and named", async () => {
  const small = await pdf(1);
  const large = await pdf(1, 2 * 1024 * 1024);
  // Stored, not deflated (the padding would look like a ZIP bomb).
  const bytes = Buffer.from(storedZip([{ name: "Klein.pdf", data: small }, { name: "Ordner/Gross.pdf", data: large }]));
  await setUserLimits(owner.id, { uploadMb: 1 });
  try {
    const preview = await importFromSource(owner, wid, space, { name: "Mix.zip", bytes }, { dryRun: true });
    assert.equal(preview.pages, 1);
    assert.equal(preview.folders, 0, "a folder left empty goes as well");
    assert.equal(preview.files, 1);
    assert.deepEqual(preview.warnings.map(englishMessage), ["Gross.pdf: larger than the 1 MB you can upload – skipped."]);
    // Notebooks are not file uploads: the import's own limits apply.
    const notebooks = await importFromSource(owner, wid, space, { name: "Mix.zip", bytes }, { dryRun: true, pdfAs: "notebook" });
    assert.equal(notebooks.notebooks, 2);
  } finally {
    await setUserLimits(owner.id, {});
  }
});
