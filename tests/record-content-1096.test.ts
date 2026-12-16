// The records' content in CSV/Excel import and export (#1096): a column can
// go into the record's content (modules/databases/import-mapping.ts, rows.import
// `contents`, modules/document-model/import-content.ts – Markdown converted, plain text a
// paragraph per line, empty values no content); the CSV export can carry a
// "Content" column with each record's content as Markdown, bounded per
// cell, only of the records the reader sees (modules/api/row-window.ts,
// modules/databases/content-column.ts); the table marks records with content from their
// preview (modules/databases/content-mark.ts, view.contentMark).
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
import { applyMapping, chooseTarget, contentValues, proposeMapping } from "../modules/databases/import-mapping";
import { importBatches, importInBatches, IMPORT_CONTENT_MAX } from "../modules/databases/import-batches";
import { recordContentTip, CONTENT_TIP_MAX } from "../modules/databases/content-mark";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-content-"));
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, rows } = await import("../modules/api/api");
const { importContentHtml, looksLikeMarkdown } = await import("../modules/document-model/import-content");
const { contentMarkdown, CONTENT_CELL_MAX } = await import("../modules/databases/content-column");
const { windowCsv } = await import("../modules/api/row-window");
const { parseCsvFile } = await import("../modules/databases/database-csv");
const { ct } = await import("../modules/platform/content-locale");
const { view: viewSchema } = await import("../modules/databases/database-schema");
const { openApiDocument } = await import("../modules/api/openapi");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
}
const ana = await person("Ana"),
  ben = await person("Ben");
const wid = await createWorkspace(ana.id, "Inhalt");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(ana, wid)).spaces[0].id;
async function db(fields: Field[]) {
  const pageId = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Bestellungen", kind: "database" })).id;
  const d = await database(pageId);
  await command(ana, { action: "database.update", pageId, version: d.version, views: d.views, fields });
  return pageId;
}
const docOf = async (rowId: string) => (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rowId))?.html ?? null;

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "n", name: "Betrag", type: "number" },
];

test("mapping: a column named Content/Inhalt goes into the content, one column at a time", () => {
  const data = {
    columns: ["Name", "Notes", "Content"],
    rows: [
      { Name: "A", Notes: "x", Content: "Zeile 1\r\nZeile 2" },
      { Name: "B", Notes: "", Content: "  " },
    ],
  };
  const proposed = proposeMapping(data, fields, true);
  assert.deepEqual(proposed.map((m) => m.target.kind), ["field", "new", "content"]);
  // Not the title, even as the first column without a property.
  const noTitle = proposeMapping({ columns: ["Inhalt", "Titel"], rows: [{ Inhalt: "t", Titel: "x" }] }, fields, false);
  assert.deepEqual(noTitle.map((m) => m.target), [{ kind: "content" }, { kind: "field", fieldId: "title" }]);
  // A property of its name wins.
  assert.equal(proposeMapping(data, [...fields, { id: "c", name: "content", type: "text" }], true)[2].target.kind, "field");
  // Choosing the content for another column skips the one that had it.
  const moved = chooseTarget(proposed, 1, { kind: "content" });
  assert.deepEqual(moved.map((m) => m.target.kind), ["field", "content", "skip"]);
  // Line breaks as \n, empty values no content.
  assert.deepEqual(contentValues(proposed, data), ["Zeile 1\nZeile 2", null]);
  const applied = applyMapping(proposed, data, fields, () => "new-id");
  assert.deepEqual(applied.contents, ["Zeile 1\nZeile 2", null]);
  assert.deepEqual(applied.columns, ["Name", "Notes"]);
  assert.ok(!("Content" in applied.rows[0]));
  assert.equal(applyMapping(chooseTarget(proposed, 2, { kind: "skip" }), data, fields).contents, undefined);
});

test("batches: the content counts towards a batch's bytes and goes with its records", async () => {
  const records = Array.from({ length: 4 }, (_, i) => ({ title: String(i) }));
  const contents = ["a".repeat(600), null, "b".repeat(600), null];
  assert.deepEqual(importBatches(records, 5000, 1000), [[0, 4]]);
  assert.deepEqual(importBatches(records, 5000, 1000, contents), [[0, 2], [2, 4]]);
  const sent: unknown[] = [];
  await importInBatches({ records, contents, bytes: 1000, send: async (batch) => (sent.push(batch.contents), { imported: batch.rows.length }) });
  assert.deepEqual(sent, [["a".repeat(600), null], ["b".repeat(600), null]]);
  // A batch without content sends none.
  const none: unknown[] = [];
  await importInBatches({ records, contents: [null, null, null, null], send: async (batch) => (none.push(batch.contents), { imported: batch.rows.length }) });
  assert.deepEqual(none, [undefined]);
});

test("the content's HTML: Markdown converted, plain text a paragraph per line", () => {
  assert.equal(importContentHtml(""), "");
  assert.equal(importContentHtml(" \n "), "");
  assert.equal(importContentHtml("Erste Zeile\r\n\r\nZweite <b>Zeile</b> & mehr"), "<p>Erste Zeile</p><p>Zweite &lt;b&gt;Zeile&lt;/b&gt; &amp; mehr</p>");
  for (const md of ["# Titel", "- eins\n- zwei", "Text mit **fett**", "[Link](https://example.org)", "> Zitat", "```\ncode\n```", "| a | b |\n| --- | --- |\n| 1 | 2 |"])
    assert.ok(looksLikeMarkdown(md), md);
  for (const plain of ["Einfach Text", "Preis: 5 * 3 = 15", "2026-11-05 geliefert", "-5 Grad"]) assert.ok(!looksLikeMarkdown(plain), plain);
  const html = importContentHtml("## Lieferung\n\n- **Paket** 1\n- [Spur](https://example.org/x)\n- [lokal](javascript:alert(1))");
  assert.match(html, /<h2[^>]*>Lieferung<\/h2>/);
  assert.match(html, /<strong>Paket<\/strong>/);
  assert.match(html, /href="https:\/\/example\.org\/x"/);
  assert.doesNotMatch(html, /javascript:/);
});

test("rows.import writes the records' content as collaborative documents", async () => {
  const pageId = await db(fields);
  const result = z.looseObject({ imported: z.number() }).parse(await command(ana, {
    action: "rows.import",
    pageId,
    rows: [{ title: "Plain" }, { title: "Markdown" }, { title: "Leer" }, { title: "Dokument" }],
    contents: ["Zeile 1\nZeile 2", "# Kopf\n\n- Punkt", null, "ignoriert"],
    documents: [null, null, null, "<p>Aus HTML</p>"],
  }));
  assert.equal(result.imported, 4);
  const byTitle = new Map((await rows(pageId)).map((r) => [String(r.cells.title), r]));
  assert.equal(await docOf(byTitle.get("Plain")!.id), "<p>Zeile 1</p><p>Zeile 2</p>");
  assert.match((await docOf(byTitle.get("Markdown")!.id))!, /<h1[^>]*>Kopf<\/h1>.*<li>/s);
  assert.equal(await docOf(byTitle.get("Leer")!.id), null);
  assert.equal(await docOf(byTitle.get("Dokument")!.id), "<p>Aus HTML</p>");
  // A Yjs state the editor opens.
  const state = await one<{ state: Uint8Array }>("SELECT state FROM row_documents WHERE row_id=?", byTitle.get("Plain")!.id);
  assert.ok(state && state.state.length > 10);
  // Too long a content is refused, nothing imported.
  await assert.rejects(
    () => command(ana, { action: "rows.import", pageId, rows: [{ title: "Lang" }], contents: ["x".repeat(IMPORT_CONTENT_MAX + 1)] }),
    (e: { name?: string; status?: number }) => e.name === "ZodError" || e.status === 400,
  );
  assert.ok(!(await rows(pageId)).some((r) => r.cells.title === "Lang"));
  // The API describes it.
  assert.match(JSON.stringify(openApiDocument()), /#1096/);
});

test("export: the content column as Markdown, bounded, only of the records the reader sees", async () => {
  const pageId = await db([...fields, { id: "inhalt", name: "Inhalt", type: "text" }]);
  await command(ana, {
    action: "rows.import",
    pageId,
    rows: [{ title: "Öffentlich" }, { title: "Ohne" }, { title: "Lang" }],
    contents: ["## Notiz\n\nmit **fett**", null, "Wort ".repeat(10_000)],
  });
  const lang = (await rows(pageId)).find((r) => r.cells.title === "Lang")!;
  // A private record of Ana's, which Ben does not see.
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,access) VALUES(?,?,?,?,?,?)", id(), pageId, JSON.stringify({ title: "Geheim" }), 99, ana.id, "private");
  const secret = (await rows(pageId)).find((r) => r.cells.title === "Geheim")!;
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", secret.id, new Uint8Array(), "<p>streng geheim</p>", id());
  await run("UPDATE rows SET content=? WHERE id=?", "<p>streng geheim</p>", secret.id);
  const view = (await database(pageId)).views[0].id;
  const csvOf = async (user: Identity, content: boolean) => {
    let text = "";
    for await (const chunk of (await windowCsv(user, pageId, { view, columns: ["title", "inhalt"], content })).chunks()) text += chunk;
    return parseCsvFile(text);
  };
  const name = `${ct("Inhalt", "Content")}${ct("Inhalt", "Content") === "Inhalt" ? " 2" : ""}`;
  const forAna = await csvOf(ana, true);
  assert.deepEqual(forAna.columns, ["Name", "Inhalt", name]);
  const cell = (csv: typeof forAna, title: string) => csv.rows.find((r) => r.Name === title)?.[name];
  assert.match(cell(forAna, "Öffentlich")!, /^## Notiz\n\nmit \*\*fett\*\*$/);
  assert.equal(cell(forAna, "Ohne"), "");
  assert.ok(cell(forAna, "Lang")!.length <= CONTENT_CELL_MAX);
  assert.ok(cell(forAna, "Lang")!.endsWith(ct("[… gekürzt]", "[… truncated]")));
  assert.equal(cell(forAna, "Geheim"), "streng geheim");
  const forBen = await csvOf(ben, true);
  assert.equal(forBen.rows.length, 3);
  assert.ok(!JSON.stringify(forBen).includes("geheim"));
  // Without the option: no column.
  assert.deepEqual((await csvOf(ana, false)).columns, ["Name", "Inhalt"]);
  assert.ok(lang);
  // Read back: the column goes into the content again.
  const back = proposeMapping(forAna, (await database(pageId)).fields, false);
  assert.equal(back.find((m) => m.column === name)?.target.kind, name === "Content" || name === "Inhalt" ? "content" : "skip");
  assert.equal(proposeMapping({ columns: ["Name", "Content"], rows: [] }, fields, false)[1].target.kind, "content");
});

test("contentMarkdown: legacy text, Flowplan links absolute, a cut cell ends with the note", () => {
  assert.equal(contentMarkdown("", "[cut]"), "");
  assert.equal(contentMarkdown("Alter Text", "[cut]"), "Alter Text");
  assert.match(contentMarkdown('<p><a href="/#page=abc">Seite</a></p>', "[cut]"), /\[Seite\]\(<?http[^)]*\/#page=abc>?\)/);
  const long = contentMarkdown(`<p>${"ä".repeat(CONTENT_CELL_MAX + 10)}</p>`, "[cut]");
  assert.ok(long.length <= CONTENT_CELL_MAX && long.endsWith("[cut]"));
});

test("content mark: from the preview, the start of its text as the tooltip", async () => {
  assert.equal(recordContentTip(undefined, "Has content"), "");
  assert.equal(recordContentTip({ text: "", hasContent: false }, "Has content"), "");
  assert.equal(recordContentTip({ text: "", hasContent: true }, "Has content"), "Has content");
  assert.equal(recordContentTip({ text: "  Kurz\n Text ", hasContent: true }, "x"), "Kurz Text");
  const tip = recordContentTip({ text: "w".repeat(500), hasContent: true }, "x");
  assert.equal(tip.length, CONTENT_TIP_MAX + 1);
  assert.ok(tip.endsWith("…"));
  // The view setting: on unless false.
  const base: View = { id: "v", name: "Tabelle", type: "table", filters: [], sorts: [] };
  for (const contentMark of [true, false]) assert.equal(viewSchema.parse({ ...base, contentMark }).contentMark, contentMark);
  assert.ok(!viewSchema.safeParse({ ...base, contentMark: "nein" }).success);
  // Imported content has a preview the table reads (no document per row).
  const pageId = await db(fields);
  await command(ana, { action: "rows.import", pageId, rows: [{ title: "Mit" }, { title: "Ohne" }], contents: ["Eine Notiz", null] });
  const { recordPreviews } = await import("../modules/databases/record-previews");
  const records = await rows(pageId);
  const { previews } = await recordPreviews(pageId, records);
  const mark = (title: string) => recordContentTip(previews.get(records.find((r) => r.cells.title === title)!.id), "Has content");
  assert.equal(mark("Mit"), "Eine Notiz");
  assert.equal(mark("Ohne"), "");
  assert.ok((await all("SELECT row_id FROM row_previews")).length >= 1);
});
