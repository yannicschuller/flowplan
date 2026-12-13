// Spreadsheets as databases, part two (#779): a .csv or .xlsx from "Neue
// Seite" with the kind "Datenbank" becomes a new database
// (modules/import-export/sheet-database.ts uploadedSheetToDatabase, POST
// /api/import/sheet-database), and the import into an existing database
// maps each column to a property – the one of its name, a new one typed by
// its values, or none (modules/databases/import-mapping.ts) – and makes the new ones in
// the same rows.import (`newFields`), only for whoever may change the
// properties. Also: a sheet whose table does not start at A1 (the header
// row was missed and every record came in empty).
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipFile } from "yazl";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

const dir = mkdtempSync(join(tmpdir(), "flowplan-sheet-database-import-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { all, one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { readSheet } = await import("../modules/viewers/sheet-preview");
const { sheetRecords, sheetDatabase, trimSheet } = await import("../modules/import-export/sheet-records");
const { uploadedSheetToDatabase } = await import("../modules/import-export/sheet-database");
const { csvImporter, parseCsvFile } = await import("../modules/databases/database-csv");
const { applyMapping, chooseTarget, mappingNeeded, proposeMapping } = await import("../modules/databases/import-mapping");
const { HttpError } = await import("../modules/platform/http-error");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Tabellen");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const other = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Andere" })).id;
const secret = id();
await run("INSERT INTO spaces(id,workspace_id,name,owner_id,encrypted) VALUES(?,?,?,?,1)", secret, wid, "Geheim", owner.id);
const create = async (title: string, kind = "document", extra: { databaseKind?: string } = {}) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind, ...extra })).id;
const refused = async (promise: Promise<unknown>, status: number) =>
  await assert.rejects(promise, (e: Error) => e instanceof HttpError && e.status === status);
const fieldsOf = async (page: string): Promise<Field[]> => JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page))!.fields);
const cellsOf = async (page: string) => (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", page)).map((r): Record<string, z.JSONType> => JSON.parse(r.cells));
const ctx = { untitled: "Untitled", unavailable: "Not available" };

/* ---------- An XLSX from minimal XML ---------- */

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
async function xlsx(sheets: { name: string; rows: string }[]) {
  const z = new ZipFile();
  const add = (name: string, xml: string) => z.addBuffer(Buffer.from(`<?xml version="1.0"?>${xml}`), name);
  add("_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add("xl/workbook.xml", `<workbook ${NS}><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  add(
    "xl/_rels/workbook.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join("")}<Relationship Id="rT" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  add("xl/styles.xml", `<styleSheet ${NS}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`);
  sheets.forEach((s, i) => add(`xl/worksheets/sheet${i + 1}.xml`, `<worksheet ${NS}><sheetData>${s.rows}</sheetData></worksheet>`));
  z.end();
  const chunks: Buffer[] = [];
  for await (const chunk of z.outputStream) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Expected XLSX bytes");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const str = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const num = (ref: string, value: number | string, style = 0) => `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${value}</v></c>`;
const row = (n: number, cells: string) => `<row r="${n}">${cells}</row>`;

// "Ausgaben": headers the database does not have (Posten, betrag, Bezahlt
// am, Erledigt, Link); "Notizen": one column.
const EXPENSES =
  row(1, `${str("A1", "Posten")}${str("B1", "betrag")}${str("C1", "Bezahlt am")}${str("D1", "Erledigt")}${str("E1", "Link")}`) +
  row(2, `${str("A2", "Miete")}${num("B2", 950)}${num("C2", 46346, 1)}${str("D2", "ja")}${str("E2", "https://example.org/miete")}`) +
  row(3, `${str("A3", "Strom")}${num("B3", "52.5")}${num("C3", 46347, 1)}${str("D3", "nein")}`);
const BOOK = await xlsx([
  { name: "Ausgaben", rows: EXPENSES },
  { name: "Notizen", rows: row(1, str("A1", "Notiz")) + row(2, str("A2", "Alles bezahlt")) },
]);
const upload = (name: string, bytes: Buffer) => ({ name, size: bytes.length, bytes: async () => bytes });

test("a table that does not start at A1: the empty rows above and columns left of it go (the header row was missed)", async () => {
  // As in a workbook whose table starts at B3.
  const book = await xlsx([
    { name: "Versetzt", rows: row(3, `${str("B3", "Name")}${str("C3", "Menge")}`) + row(4, `${str("B4", "Äpfel")}${num("C4", 3)}`) + row(6, `${str("B6", "Birnen")}${num("C6", 5)}`) },
  ]);
  const sheet = await readSheet(book, "versetzt.xlsx", 0);
  // The preview keeps the sheet as it is …
  assert.deepEqual(sheet.rows[0], []);
  // … the import and "As database" start at the table.
  assert.deepEqual(trimSheet(sheet.rows)[0], ["Name", "Menge"]);
  assert.deepEqual(sheetRecords(sheet.rows), { columns: ["Name", "Menge"], rows: [{ Name: "Äpfel", Menge: "3" }, { Name: "Birnen", Menge: "5" }] });
  const made = sheetDatabase(sheet.rows, true);
  assert.deepEqual(made.fields.map((f) => [f.name, f.type]), [["Name", "text"], ["Menge", "number"]]);
  assert.deepEqual(made.rows, [{ title: "Äpfel", f1: 3 }, { title: "Birnen", f1: 5 }]);
  // A CSV with empty lines and an empty column first, too.
  assert.deepEqual(trimSheet([[], ["", ""], ["", "a", "b"], ["", "1"]]), [["a", "b"], ["1"]]);
  assert.deepEqual(trimSheet([[], [""]]), []);
});

const target: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "note", name: "Notiz", type: "text" },
  { id: "created", name: "Erstellt", type: "created_at" },
];

test("the mapping: by name (letter case and spaces aside), else a new property typed by its values, the title from the first column", async () => {
  const data = sheetRecords((await readSheet(BOOK, "haushalt.xlsx", 0)).rows);
  assert.equal(mappingNeeded(data.columns, target), true);
  const proposed = proposeMapping(data, target, true);
  assert.deepEqual(
    proposed.map((m) => [m.column, m.target, m.detected]),
    [
      // No column is named like the title: the first without a property fills it.
      ["Posten", { kind: "field", fieldId: "title" }, "text"],
      ["betrag", { kind: "field", fieldId: "amount" }, "number"],
      ["Bezahlt am", { kind: "new", type: "date" }, "date"],
      ["Erledigt", { kind: "new", type: "checkbox" }, "checkbox"],
      ["Link", { kind: "new", type: "url" }, "url"],
    ],
  );
  assert.equal(proposed[0].sample, "Miete");
  // Without the right to add properties: those columns are skipped.
  assert.deepEqual(
    proposeMapping(data, target, false).map((m) => m.target.kind),
    ["field", "field", "skip", "skip", "skip"],
  );
  // A property for one column only: choosing it elsewhere skips the first.
  const moved = chooseTarget(proposed, 4, { kind: "field", fieldId: "note" });
  const again = chooseTarget(moved, 3, { kind: "field", fieldId: "note" });
  assert.deepEqual(again.map((m) => m.target.kind), ["field", "field", "new", "field", "skip"]);
  // The rows by property name; new properties named after their column.
  const ids = ["n1", "n2", "n3"];
  const mapped = applyMapping(chooseTarget(proposed, 4, { kind: "skip" }), data, target, () => ids.shift()!);
  assert.deepEqual(mapped.newFields, [
    { id: "n1", name: "Bezahlt am", type: "date" },
    { id: "n2", name: "Erledigt", type: "checkbox" },
  ]);
  assert.deepEqual(mapped.columns, ["Name", "Betrag", "Bezahlt am", "Erledigt"]);
  assert.deepEqual(mapped.rows[0], { Name: "Miete", Betrag: "950", "Bezahlt am": "2026-11-20", Erledigt: "ja" });
  const all = [...target, ...mapped.newFields];
  const importer = csvImporter(all.filter((f) => f.type !== "created_at" && mapped.columns.includes(f.name)), all, ctx);
  assert.deepEqual(mapped.rows.map(importer), [
    { title: "Miete", amount: 950, n1: "2026-11-20", n2: true },
    { title: "Strom", amount: 52.5, n1: "2026-11-21", n2: false },
  ]);
  // A new property for a column named like one: a name of its own.
  const twice = applyMapping(chooseTarget(proposed, 1, { kind: "new", type: "number" }), data, target, () => "x");
  assert.deepEqual(twice.newFields.map((f) => f.name), ["betrag 2", "Bezahlt am", "Erledigt", "Link"]);
});

test("the mapping is left out when every column has its property (a CSV exported from Flowplan); a title column that matches stays", () => {
  const exported = parseCsvFile("Name,Betrag,Notiz,Erstellt\nA,1,x,2026-01-01T00:00:00Z\n");
  assert.equal(mappingNeeded(exported.columns, target), false);
  const proposed = proposeMapping(exported, target, true);
  // Computed properties are never filled.
  assert.deepEqual(proposed.map((m) => m.target), [
    { kind: "field", fieldId: "title" },
    { kind: "field", fieldId: "amount" },
    { kind: "field", fieldId: "note" },
    { kind: "skip" },
  ]);
  const mapped = applyMapping(proposed, exported, target);
  assert.deepEqual(mapped, { columns: ["Name", "Betrag", "Notiz"], rows: [{ Name: "A", Betrag: "1", Notiz: "x" }], newFields: [] });
  // Other spelling, same property.
  assert.equal(mappingNeeded([" name ", "BETRAG"], target), false);
  // Formula-like text stays text after the mapping (csvImportText).
  const formula = parseCsvFile("Name,Neu\n'=SUM(1),'@x\n");
  const m = applyMapping(proposeMapping(formula, target, true), formula, target, () => "neu");
  assert.deepEqual(m.rows, [{ Name: "=SUM(1)", Neu: "@x" }]);
});

test("rows.import with new properties: made in the same call with their types, then filled; only by whoever may change the properties", async () => {
  const db = await create("Haushalt", "database", { databaseKind: "empty" });
  const [n1, n2, n3] = [id(), id(), id()];
  const newFields = [
    { id: n1, name: "Betrag", type: "number" },
    { id: n2, name: "Bezahlt am", type: "date" },
    { id: n3, name: "Erledigt", type: "checkbox" },
  ];
  const rows = [
    { title: "Miete", [n1]: 950, [n2]: "2026-11-20", [n3]: true },
    { title: "Strom", [n1]: 52.5, [n2]: "2026-11-21T14:30", [n3]: false },
  ];
  // A viewer may neither import nor add properties; nothing changes.
  await refused(command(viewer, { action: "rows.import", pageId: db, rows, newFields }), 403);
  await refused(command(stranger, { action: "rows.import", pageId: db, rows, newFields }), 403);
  await refused(command({ ...editor, apiScope: "read" }, { action: "rows.import", pageId: db, rows, newFields }), 403);
  assert.equal((await fieldsOf(db)).length, 1);
  // Only the types an import can fill, new ids and names.
  await assert.rejects(command(owner, { action: "rows.import", pageId: db, rows: [], newFields: [{ id: id(), name: "Formel", type: "formula" }] }));
  await assert.rejects(command(owner, { action: "rows.import", pageId: db, rows: [], newFields: [{ id: "title", name: "Neu", type: "text" }] }));
  await refused(command(owner, { action: "rows.import", pageId: db, rows: [], newFields: [{ id: id(), name: " name ", type: "text" }] }), 400);
  await refused(command(owner, { action: "rows.import", pageId: db, rows: [], newFields: [{ id: n1, name: "A", type: "text" }, { id: n1, name: "B", type: "text" }] }), 400);
  // A value that does not fit refuses the whole call – the new properties too.
  await refused(command(owner, { action: "rows.import", pageId: db, rows: [{ title: "X", [n1]: "viel" }], newFields }), 400);
  assert.equal((await fieldsOf(db)).length, 1);

  // An editor of the workspace may.
  const done = z.object({ imported: z.number(), newFields: z.unknown() }).parse(await command(editor, { action: "rows.import", pageId: db, rows, newFields, timeZone: "Europe/Berlin" }));
  assert.equal(done.imported, 2);
  assert.deepEqual(done.newFields, [n1, n2, n3]);
  assert.deepEqual((await fieldsOf(db)).map((f) => [f.name, f.type]), [["Name", "text"], ["Betrag", "number"], ["Bezahlt am", "date"], ["Erledigt", "checkbox"]]);
  assert.deepEqual((await cellsOf(db)).map((c) => [c.title, c[n1], c[n2], c[n3]]), [
    ["Miete", 950, "2026-11-20", true],
    ["Strom", 52.5, "2026-11-21T14:30", false],
  ]);
  // Without newFields as before.
  await command(owner, { action: "rows.import", pageId: db, rows: [{ title: "Wasser", [n1]: 30 }] });
  assert.equal((await fieldsOf(db)).length, 4);
  assert.equal((await cellsOf(db)).length, 3);
});

test("a spreadsheet from Neue Seite: a new database in the chosen place, typed like As database, nothing of the file kept", async () => {
  const uploadsBefore = (() => {
    try {
      return readdirSync(join(dir, "uploads")).length;
    } catch {
      return 0;
    }
  })();
  const filesBefore = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files"))!.n);
  const folder = await create("Finanzen");

  // Several sheets, none chosen: their names, nothing made.
  const pagesBefore = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages"))!.n);
  assert.deepEqual(await uploadedSheetToDatabase(owner, upload("Haushalt 2026.xlsx", BOOK), { spaceId: team, parentId: folder, sheet: null }), { sheets: ["Ausgaben", "Notizen"] });
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages"))!.n), pagesBefore);

  // The sheet chosen: below the page, named after the file and the sheet.
  const made = await uploadedSheetToDatabase(owner, upload("Haushalt 2026.xlsx", BOOK), { spaceId: team, parentId: folder, sheet: "0" });
  if (!("id" in made)) throw new Error("Expected the selected sheet to create a database");
  assert.equal(made.title, "Haushalt 2026 – Ausgaben");
  assert.equal(made.rows, 2);
  assert.equal(made.parentId, folder);
  const page = (await one<{ kind: string; parent_id: string | null; space_id: string }>("SELECT kind,parent_id,space_id FROM pages WHERE id=?", made.id))!;
  assert.deepEqual(page, { kind: "database", parent_id: folder, space_id: team });
  assert.deepEqual((await fieldsOf(made.id)).map((f) => [f.name, f.type]), [
    ["Posten", "text"],
    ["betrag", "number"],
    ["Bezahlt am", "date"],
    ["Erledigt", "checkbox"],
    ["Link", "url"],
  ]);
  assert.deepEqual((await cellsOf(made.id)).map((c) => [c.title, c.f1, c.f2, c.f3, c.f4]), [
    ["Miete", 950, "2026-11-20", true, "https://example.org/miete"],
    ["Strom", 52.5, "2026-11-21", false, undefined],
  ]);

  // A CSV at the top of another space; one sheet asks nothing.
  const csv = Buffer.from("Stadt;Einwohner\nKöln;1084831\nBonn;336465\n");
  const cities = await uploadedSheetToDatabase(editor, upload("Städte.csv", csv), { spaceId: other, parentId: null, sheet: null });
  if (!("id" in cities)) throw new Error("Expected a database for the CSV");
  assert.equal(cities.title, "Städte");
  assert.deepEqual(await one("SELECT parent_id,space_id FROM pages WHERE id=?", cities.id), { parent_id: null, space_id: other });
  assert.deepEqual((await fieldsOf(cities.id)).map((f) => [f.name, f.type]), [["Stadt", "text"], ["Einwohner", "number"]]);
  // One sheet of a workbook: made at once, without the sheet in its title.
  const single = await xlsx([{ name: "Tabelle1", rows: row(1, str("A1", "Name")) + row(2, str("A2", "Eins")) }]);
  const list = await uploadedSheetToDatabase(owner, upload("liste.xlsx", single), { spaceId: team, parentId: "", sheet: null });
  if (!("title" in list)) throw new Error("Expected a database for the single sheet");
  assert.equal(list.title, "liste");

  // Who and where: the rights to create a page there, a plaintext space,
  // a parent in that space, no API token; a spreadsheet within the limits.
  await refused(uploadedSheetToDatabase(viewer, upload("x.csv", csv), { spaceId: team, parentId: null, sheet: null }), 403);
  await refused(uploadedSheetToDatabase(stranger, upload("x.csv", csv), { spaceId: team, parentId: null, sheet: null }), 403);
  await refused(uploadedSheetToDatabase({ ...owner, apiScope: "write" }, upload("x.csv", csv), { spaceId: team, parentId: null, sheet: null }), 403);
  await refused(uploadedSheetToDatabase(owner, upload("x.csv", csv), { spaceId: secret, parentId: null, sheet: null }), 409);
  await refused(uploadedSheetToDatabase(owner, upload("x.csv", csv), { spaceId: other, parentId: folder, sheet: null }), 400);
  await refused(uploadedSheetToDatabase(owner, upload("x.pdf", csv), { spaceId: team, parentId: null, sheet: null }), 415);
  await refused(uploadedSheetToDatabase(owner, upload("alt.xls", csv), { spaceId: team, parentId: null, sheet: null }), 415);
  await refused(uploadedSheetToDatabase(owner, upload("kaputt.xlsx", csv), { spaceId: team, parentId: null, sheet: null }), 422);
  await refused(uploadedSheetToDatabase(owner, upload("leer.csv", Buffer.from("\n\n")), { spaceId: team, parentId: null, sheet: null }), 400);
  const previous = process.env.FLOWPLAN_SHEET_PREVIEW_MB;
  process.env.FLOWPLAN_SHEET_PREVIEW_MB = "0.00001";
  try {
    await refused(uploadedSheetToDatabase(owner, upload("Haushalt.xlsx", BOOK), { spaceId: team, parentId: null, sheet: "0" }), 413);
  } finally {
    if (previous === undefined) delete process.env.FLOWPLAN_SHEET_PREVIEW_MB;
    else process.env.FLOWPLAN_SHEET_PREVIEW_MB = previous;
  }
  // Nothing of the files was stored.
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files"))!.n), filesBefore);
  const uploadsAfter = (() => {
    try {
      return readdirSync(join(dir, "uploads")).length;
    } catch {
      return 0;
    }
  })();
  assert.equal(uploadsAfter, uploadsBefore);
});
