// What an import, a template or a clip stores is what the editor's state
// gives (#1106): the state keeps marks on text only, so one <mark> across a
// line break or a mention is two after a save. With the importer's own HTML
// stored, the first save looked like a change (#1101: 55 marks became 99).
// Every way in here: the first save, which adds nothing, leaves the stored
// HTML as it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import type { ImportTree } from "../modules/import-export/importers/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-stored-html-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { cleanHtml, htmlState, stateHtml, storedCleanDocument, storedDocument } = await import("../modules/document-model/document-server");
const { ensureRowDocument, syncRowDocument } = await import("../modules/document-model/row-document");
const { writeZip, exportArchive, importArchive } = await import("../modules/import-export/archive");
const { importZip } = await import("../modules/import-export/zip-import");
const { writeImport } = await import("../modules/import-export/importers/write");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(uid, "Marks");
const space = (await bootstrap(ana, wid)).spaces[0].id;

// A highlight and a text colour across line breaks, as importers write them.
const SAMPLE =
  '<p><mark style="background-color:#e3d3fa">eins<br>zwei<br>drei</mark> und <span style="color:#e03131">rot<br />weiter</span></p>' +
  '<ul><li>ohne Absatz <mark style="background-color:#ffd8a8">a<br>b</mark></li></ul>';
const marks = (html: string) => html.match(/<mark\b/g)?.length ?? 0;
// An update that adds nothing: a save of the document as it is.
const nothingNew = (state: Uint8Array) => {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    return Buffer.from(Y.encodeStateAsUpdate(doc, Y.encodeStateVector(doc))).toString("base64");
  } finally {
    doc.destroy();
  }
};
type Stored = { html: string; state: Uint8Array; generation: string };
const pageDocument = async (pageId: string) => (await one<Stored>("SELECT html,state,generation FROM documents WHERE page_id=?", pageId))!;
async function firstSaveChangesNothing(pageId: string) {
  const before = await pageDocument(pageId);
  assert.ok(marks(before.html), before.html);
  await command(ana, { action: "document.sync", pageId, generation: before.generation, update: nothingNew(before.state) });
  assert.equal((await pageDocument(pageId)).html, before.html);
}
async function firstRecordSaveChangesNothing(pageId: string) {
  const [row] = await all<{ id: string; content: string }>("SELECT * FROM rows WHERE page_id=? AND content LIKE '%<mark%'", pageId);
  assert.ok(row, "a record with the content");
  const before = await ensureRowDocument(row as never);
  await syncRowDocument(ana, pageId, row.id, before.generation, nothingNew(before.state));
  assert.equal((await one<Stored>("SELECT html FROM row_documents WHERE row_id=?", row.id))!.html, before.html);
  // No version of a change nobody made.
  assert.equal((await all("SELECT id FROM row_snapshots WHERE row_id=?", row.id)).length, 0);
}
const byTitle = async (title: string) => (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title=? AND deleted_at IS NULL ORDER BY created_at DESC", wid, title))!.id;

test("the stored HTML is what the state gives; nothing stays nothing", () => {
  const clean = cleanHtml(SAMPLE);
  const stored = storedDocument(SAMPLE);
  assert.equal(marks(clean), 2);
  assert.equal(marks(stored.html), 5);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, stored.state);
  assert.equal(stateHtml(doc), stored.html);
  doc.destroy();
  // Once more through it: the same.
  assert.equal(storedCleanDocument(stored.html).html, stored.html);
  const text = (html: string) => html.replace(/<br \/>/g, "\n").replace(/<[^>]+>/g, "");
  assert.equal(text(stored.html), text(clean));
  // An empty text stays empty; its state is the blank page's.
  const empty = storedDocument("");
  const blank = new Y.Doc();
  Y.applyUpdate(blank, empty.state);
  assert.deepEqual([empty.html, stateHtml(blank)], ["", "<p></p>"]);
  blank.destroy();
});

test("page.import: short, and long in a worker thread", async () => {
  for (const [format, content] of [
    ["html", SAMPLE],
    ["html", SAMPLE.repeat(200)],
  ]) {
    const { id: pageId } = (await command(ana, { action: "page.import", workspaceId: wid, spaceId: space, title: "Import", content, format })) as { id: string };
    await firstSaveChangesNothing(pageId);
  }
});

test("the importers' pages, days and records (Notion, Obsidian …)", async () => {
  const tree = (title: string): ImportTree => ({
    source: "notion",
    title,
    files: new Map(),
    warnings: [],
    pages: [
      { key: "a", title: `${title} Seite`, html: SAMPLE, kind: "document" } as ImportTree["pages"][number],
      {
        key: "b",
        title: `${title} Datenbank`,
        html: "",
        kind: "database",
        database: {
          fields: [{ id: "title", name: "Name", type: "text" }],
          views: [{ id: id(), name: "Tabelle", type: "table", filters: [], sorts: [] }],
          rows: [{ cells: { title: "Eintrag" }, html: SAMPLE }],
        },
      } as unknown as ImportTree["pages"][number],
    ],
  });
  await writeImport(ana, wid, space, tree("Notion"));
  await firstSaveChangesNothing(await byTitle("Notion Seite"));
  await firstRecordSaveChangesNothing(await byTitle("Notion Datenbank"));
  const notes = tree("Notizen");
  notes.pages.pop();
  const result = await writeImport(ana, wid, space, notes, "database");
  await firstRecordSaveChangesNothing(result.rootIds[0]);
});

test("a ZIP with Notion's HTML export and with Markdown", async () => {
  const body = '<p><mark class="highlight-purple_background">lila<br/>weiter<br/>Ende</mark></p>';
  const zip = await writeZip([
    ["Seite 0123456789abcdef0123456789abcdef.html", Buffer.from(`<html><body><article class="page sans"><header><h1 class="page-title">Zip-Seite</h1></header><div class="page-body">${body}</div></article></body></html>`)],
    ["Notiz.md", Buffer.from("Text mit ==einer\nMarkierung== und mehr\n\n- eins\n- zwei\n")],
  ] as never);
  await importZip(ana, wid, space, zip as never);
  await firstSaveChangesNothing(await byTitle("Zip-Seite"));
  const note = await pageDocument(await byTitle("Notiz"));
  await command(ana, { action: "document.sync", pageId: await byTitle("Notiz"), generation: note.generation, update: nothingNew(note.state) });
  assert.equal((await pageDocument(await byTitle("Notiz"))).html, note.html);
});

test("records of a CSV import, templates, copies and Flowplan's own archive", async () => {
  const { id: base } = (await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "CSV", kind: "database" })) as { id: string };
  await command(ana, { action: "rows.import", pageId: base, rows: [{ title: "Eintrag" }], documents: [SAMPLE] });
  await firstRecordSaveChangesNothing(base);
  // A source stored before this change: its HTML as an importer wrote it.
  const { id: source } = (await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Quelle" })) as { id: string };
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", cleanHtml(SAMPLE), htmlState(SAMPLE), source);
  const template = (await command(ana, { action: "template.save", pageId: source, name: "Vorlage", spaceId: null })) as { id: string };
  const { id: fromTemplate } = (await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Aus Vorlage", templateId: template.id })) as { id: string };
  await firstSaveChangesNothing(fromTemplate);
  const other = await createWorkspace(uid, "Archiv");
  await importArchive(ana, other, await exportArchive(ana, wid) as never);
  const copy = (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title='Quelle'", other))!;
  await firstSaveChangesNothing(copy.id);
});
