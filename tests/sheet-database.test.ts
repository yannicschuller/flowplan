// Spreadsheets as databases (#779): an .xlsx sheet's rows as records – the
// database import (modules/import-export/sheet-records.ts sheetRecords, then the CSV's
// csvImporter and rows.import) and "As database" in the viewer
// (modules/import-export/sheet-database.ts sheetToDatabase): header row, several sheets,
// dates (with their time), numbers, formulas' cached values, booleans,
// empty cells and rows, the preview's limits, formula-like text, who may,
// and the file left as it was. The XLSX files are built here from minimal
// XML, as in tests/sheet-preview.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipFile } from "yazl";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

const dir = mkdtempSync(join(tmpdir(), "flowplan-sheet-database-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { all, one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { readSheet } = await import("../modules/viewers/sheet-preview");
const { sheetRecords, sheetDatabase, sheetDateValue } = await import("../modules/import-export/sheet-records");
const { canMakeDatabase, importSheetCells, sheetToDatabase } = await import("../modules/import-export/sheet-database");
const { csvImporter } = await import("../modules/databases/database-csv");
const { HttpError } = await import("../modules/platform/http-error");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  viewer = await user("Viewer"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Tabellen");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const create = async (title: string, kind = "document", parentId?: string) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind, ...(!!parentId && { parentId }) })).id;
const folder = await create("Projekte");
const doc = await create("Umsatz", "document", folder);
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
async function file(name: string, content: string | Buffer, page = doc) {
  const fid = id();
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  writeFileSync(join(uploads, fid), bytes);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, name, "application/octet-stream", bytes.length, owner.id);
  return fid;
}
const refused = async (promise: Promise<unknown>, status: number) =>
  await assert.rejects(promise, (e: Error) => e instanceof HttpError && e.status === status);

/* ---------- An XLSX from minimal XML ---------- */

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
async function xlsx(sheets: { name: string; rows: string }[], strings: string[] = []) {
  const z = new ZipFile();
  const add = (name: string, xml: string) => z.addBuffer(Buffer.from(`<?xml version="1.0"?>${xml}`), name);
  add("_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add("xl/workbook.xml", `<workbook ${NS}><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  add(
    "xl/_rels/workbook.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join("")}<Relationship Id="rS" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rT" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  add("xl/sharedStrings.xml", `<sst ${NS}>${strings.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`);
  // Style 1: a date (14), style 2: a date with a time (22).
  add("xl/styles.xml", `<styleSheet ${NS}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="22"/></cellXfs></styleSheet>`);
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

// "Aufträge": a header from shared strings, a text, number, date, date with
// time, boolean, formula (cached value) and link column; an empty row, an
// empty cell, and text that looks like a formula. "Leer" has nothing.
const ORDERS =
  row(1, `<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c><c r="G1" t="s"><v>6</v></c>`) +
  row(2, `${str("A2", "Nord")}${num("B2", 1200)}${num("C2", 46346, 1)}${num("D2", "46346.604166666664", 2)}<c r="E2" t="b"><v>1</v></c><c r="F2"><f>B2*2</f><v>2400</v></c>${str("G2", "https://example.org/nord")}`) +
  row(4, `${str("A4", "Süd")}${num("B4", "950.5")}${num("C4", 46347, 1)}<c r="E4" t="b"><v>0</v></c><c r="F4"><f>B4*2</f><v>1901</v></c>`) +
  row(5, `${str("A5", "=West")}${num("B5", "-3")}${num("C5", 46348, 1)}${num("D5", 46348, 2)}<c r="E5" t="b"><v>1</v></c><c r="F5" t="str"><f>A5&amp;"!"</f><v>=West!</v></c>${str("G5", "www.example.org")}`);
const HEAD = ["Region", "Umsatz", "Datum", "Termin", "Bezahlt", "Doppelt", "Link"];
const BOOK = await xlsx(
  [
    { name: "Aufträge", rows: ORDERS },
    { name: "Kunden", rows: row(1, `${str("A1", "Name")}${str("B1", "Seit")}`) + row(2, `${str("A2", "Acme")}${num("B2", 45000, 1)}`) },
    { name: "Leer", rows: "" },
  ],
  HEAD,
);

test("sheetRecords: the first row names the columns, empty rows go, formula-like text stays text", () => {
  const read = sheetRecords([
    ["Name", " Menge ", "", "Name", "Notiz"],
    ["A", "1", "x", "doppelt", "'=SUM(1)"],
    [],
    ["", "", "", "", ""],
    ["B"],
  ]);
  // Trimmed names; one without a name or used twice is left out.
  assert.deepEqual(read.columns, ["Name", "Menge", "Notiz"]);
  assert.deepEqual(read.rows, [
    // The apostrophe the CSV export puts before formula-like text comes off,
    // the rest stays text.
    { Name: "A", Menge: "1", Notiz: "=SUM(1)" },
    // Missing cells are empty.
    { Name: "B", Menge: "", Notiz: "" },
  ]);
  assert.deepEqual(sheetRecords([]), { columns: [], rows: [] });
  assert.equal(sheetDateValue("2026-11-20 14:30"), "2026-11-20T14:30");
  assert.equal(sheetDateValue(" 2026-11-20 14:30:05 "), "2026-11-20T14:30:05");
  assert.equal(sheetDateValue("2026-11-20"), null);
  assert.equal(sheetDateValue("14:30"), null);
});

test("xlsx into an existing database: the CSV's way – numbers, dates with their time, booleans, cached formula values, empty cells", async () => {
  const fields: Field[] = [
    { id: "title", name: "Region", type: "text" },
    { id: "n", name: "Umsatz", type: "number" },
    { id: "d", name: "Datum", type: "date" },
    { id: "t", name: "Termin", type: "date" },
    { id: "c", name: "Bezahlt", type: "checkbox" },
    { id: "f", name: "Doppelt", type: "number" },
    { id: "u", name: "Link", type: "url" },
    { id: "x", name: "Nicht in der Datei", type: "text" },
  ];
  const sheet = await readSheet(BOOK, "auftraege.xlsx", 0);
  assert.deepEqual(sheet.sheets, ["Aufträge", "Kunden", "Leer"]);
  const read = sheetRecords(sheet.rows);
  assert.deepEqual(read.columns, HEAD);
  const columns = new Set(read.columns);
  const importer = csvImporter(fields.filter((f) => columns.has(f.name)), fields, { untitled: "Untitled", unavailable: "Not available" });
  assert.deepEqual(read.rows.map(importer), [
    { title: "Nord", n: 1200, d: "2026-11-20", t: "2026-11-20T14:30", c: true, f: 2400, u: "https://example.org/nord" },
    // The empty row 3 is left out; an empty cell stays empty.
    { title: "Süd", n: 950.5, d: "2026-11-21", t: "", c: false, f: 1901, u: "" },
    // Text that looks like a formula, and a formula's cached text, stay text.
    { title: "=West", n: -3, d: "2026-11-22", t: "2026-11-22", c: true, f: "=West!", u: "www.example.org" },
  ]);
  // Another sheet: its own columns.
  const customers = sheetRecords((await readSheet(BOOK, "auftraege.xlsx", 1)).rows);
  assert.deepEqual(customers, { columns: ["Name", "Seit"], rows: [{ Name: "Acme", Seit: "2023-03-15" }] });
  // An empty sheet: nothing.
  assert.deepEqual(sheetRecords((await readSheet(BOOK, "auftraege.xlsx", 2)).rows), { columns: [], rows: [] });
});

test("the import route: the database's write rights, only .xlsx, the sheet asked for, nothing kept; rows.import takes the records", async () => {
  const database = await create("Aufträge", "database", folder);
  const upload = (name = "auftraege.xlsx", bytes = BOOK) => ({ name, size: bytes.length, bytes: async () => bytes });
  const first = await importSheetCells(owner, database, upload(), undefined);
  assert.equal(first.sheet, 0);
  assert.deepEqual(first.rows[0], HEAD);
  const second = await importSheetCells(owner, database, upload(), "1");
  assert.equal(second.sheet, 1);
  assert.deepEqual(second.rows, [["Name", "Seit"], ["Acme", "2023-03-15"]]);
  await refused(importSheetCells(viewer, database, upload(), 0), 403);
  await refused(importSheetCells(stranger, database, upload(), 0), 403);
  await refused(importSheetCells(owner, doc, upload(), 0), 400);
  await refused(importSheetCells(owner, database, upload("alt.xls", Buffer.from("d0cf11e0", "hex")), 0), 415);
  await refused(importSheetCells(owner, database, upload("liste.csv", Buffer.from("a,b")), 0), 415);
  await refused(importSheetCells(owner, database, upload("kaputt.xlsx", Buffer.from("not a zip")), 0), 422);
  const previous = process.env.FLOWPLAN_SHEET_PREVIEW_MB;
  process.env.FLOWPLAN_SHEET_PREVIEW_MB = "0.0001";
  try {
    await refused(importSheetCells(owner, database, upload(), 0), 413);
  } finally {
    if (previous === undefined) delete process.env.FLOWPLAN_SHEET_PREVIEW_MB;
    else process.env.FLOWPLAN_SHEET_PREVIEW_MB = previous;
  }
  // Into the database's own properties, the CSV's way.
  const { fields } = (await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", database))!;
  const schema: Field[] = JSON.parse(fields);
  const read = sheetRecords(first.rows);
  const titleName = schema[0].name;
  const renamed = read.rows.map((r) => ({ ...r, [titleName]: r.Region }));
  const columns = new Set([...read.columns, titleName]);
  const imported = renamed.map(csvImporter(schema.filter((f) => columns.has(f.name)), schema, { untitled: "Untitled", unavailable: "Not available" }));
  await command(owner, { action: "rows.import", pageId: database, rows: imported, timeZone: "Europe/Berlin" });
  const titles = (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", database)).map((r) => JSON.parse(r.cells)[schema[0].id]);
  assert.ok(["Nord", "Süd", "=West"].every((t) => titles.includes(t)), JSON.stringify(titles));
});

test("sheetDatabase: properties typed by their values, the first column the title, dates keep their time; without a header row numbered", async () => {
  const rows = (await readSheet(BOOK, "auftraege.xlsx", 0)).rows;
  const made = sheetDatabase(rows, true, (n) => `Spalte ${n}`);
  assert.deepEqual(
    made.fields.map((f) => [f.id, f.name, f.type]),
    [
      ["title", "Region", "text"],
      ["f1", "Umsatz", "number"],
      ["f2", "Datum", "date"],
      ["f3", "Termin", "date"],
      ["f4", "Bezahlt", "checkbox"],
      // A column of formulas with a text result among numbers: text.
      ["f5", "Doppelt", "text"],
      ["f6", "Link", "url"],
    ],
  );
  assert.deepEqual(made.rows, [
    { title: "Nord", f1: 1200, f2: "2026-11-20", f3: "2026-11-20T14:30", f4: true, f5: "2400", f6: "https://example.org/nord" },
    { title: "Süd", f1: 950.5, f2: "2026-11-21", f4: false, f5: "1901" },
    { title: "=West", f1: -3, f2: "2026-11-22", f3: "2026-11-22", f4: true, f5: "=West!", f6: "https://www.example.org" },
  ]);
  const plain = sheetDatabase([["a", "1"], ["b", "2"]], false, (n) => `Spalte ${n}`);
  assert.deepEqual(plain.fields.map((f) => [f.name, f.type]), [["Spalte 1", "text"], ["Spalte 2", "number"]]);
  assert.equal(plain.rows.length, 2);
});

test("As database: next to the file's page, the shown sheet, the file unchanged; only for whoever may create a page there", async () => {
  const fid = await file("auftraege.xlsx", BOOK);
  const before = readFileSync(join(uploads, fid));
  const stored = { id: fid, page_id: doc, name: "auftraege.xlsx", mime: "" };
  assert.equal(await canMakeDatabase(owner, stored), true);
  // A viewer of the workspace reads the file, but creates nothing.
  assert.equal(await canMakeDatabase(viewer, stored), false);
  assert.equal(await canMakeDatabase({ ...owner, apiScope: "write" }, stored), false);
  await refused(sheetToDatabase(viewer, fid, {}), 403);
  await refused(sheetToDatabase(stranger, fid, {}), 403);

  const made = await sheetToDatabase(owner, fid, { sheet: 0 });
  assert.equal(made.title, "auftraege – Aufträge");
  assert.equal(made.rows, 3);
  assert.equal(made.truncated, false);
  const page = (await one<{ kind: string; parent_id: string | null; space_id: string; title: string }>("SELECT kind,parent_id,space_id,title FROM pages WHERE id=?", made.id))!;
  // Beside the page the file is in.
  assert.deepEqual(page, { kind: "database", parent_id: folder, space_id: team, title: "auftraege – Aufträge" });
  const database = (await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", made.id))!;
  const fields: Field[] = JSON.parse(database.fields);
  assert.deepEqual(fields.map((f) => f.type), ["text", "number", "date", "date", "checkbox", "text", "url"]);
  const views: { type: string }[] = JSON.parse(database.views);
  assert.deepEqual(views.map((v) => v.type), ["table"]);
  const cells = (await all<{ cells: string; created_by: string }>("SELECT cells,created_by FROM rows WHERE page_id=? ORDER BY position", made.id)).map((r) => JSON.parse(r.cells));
  assert.deepEqual(cells.map((c) => [c.title, c.f1, c.f3]), [["Nord", 1200, "2026-11-20T14:30"], ["Süd", 950.5, undefined], ["=West", -3, "2026-11-22"]]);
  // The other sheet, and without the header row.
  const customers = await sheetToDatabase(owner, fid, { sheet: 1, header: false });
  assert.equal(customers.title, "auftraege – Kunden");
  assert.equal(customers.rows, 2);
  // An empty sheet makes nothing.
  await refused(sheetToDatabase(owner, fid, { sheet: 2 }), 400);
  // The file itself is as it was.
  assert.deepEqual(readFileSync(join(uploads, fid)), before);

  // A CSV at the top of the space: the database there too, named after the file.
  const top = await create("Oben");
  const csv = await file("Städte.csv", "Stadt;Einwohner\nKöln;1084831\nBonn;336465\n", top);
  const cities = await sheetToDatabase(owner, csv, {});
  assert.equal(cities.title, "Städte");
  assert.equal((await one<{ parent_id: string | null }>("SELECT parent_id FROM pages WHERE id=?", cities.id))!.parent_id, null);
  const typed: Field[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", cities.id))!.fields);
  assert.deepEqual(typed.map((f) => [f.name, f.type]), [["Stadt", "text"], ["Einwohner", "number"]]);
});

test("As database: the preview's limits – 5,000 rows, then cut and said so", async () => {
  const rows = [row(1, `${str("A1", "Nr")}${str("B1", "Wert")}`), ...Array.from({ length: 5001 }, (_, i) => row(i + 2, `${num(`A${i + 2}`, i + 1)}${str(`B${i + 2}`, `Zeile ${i + 1}`)}`))].join("");
  const fid = await file("lang.xlsx", await xlsx([{ name: "Lang", rows }]));
  const made = await sheetToDatabase(owner, fid, {});
  assert.equal(made.truncated, true);
  // 5,000 rows read, the first of them the header.
  assert.equal(made.rows, 4999);
  assert.equal(made.title, "lang");
});

test("Convert to table (#790): below the document the card is in, with its view for the embed", async () => {
  const host = await create("Bericht", "document", folder);
  const fid = await file("auftraege.xlsx", BOOK, host);
  const before = readFileSync(join(uploads, fid));
  const made = await sheetToDatabase(owner, fid, { sheet: 0, parentId: host });
  assert.equal(made.title, "auftraege – Aufträge");
  assert.equal(made.rows, 3);
  // The table view the browser embeds.
  assert.equal(made.view.type, "table");
  const stored = (await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", made.id))!;
  const views: { id: string }[] = JSON.parse(stored.views);
  assert.deepEqual(views.map((v) => v.id), [made.view.id]);
  // Typed as "As database".
  const storedFields: Field[] = JSON.parse(stored.fields);
  assert.deepEqual(storedFields.map((f) => f.type), ["text", "number", "date", "date", "checkbox", "text", "url"]);
  // A sub-page of the document, not beside it.
  const page = (await one<{ kind: string; parent_id: string | null; space_id: string }>("SELECT kind,parent_id,space_id FROM pages WHERE id=?", made.id))!;
  assert.deepEqual(page, { kind: "database", parent_id: host, space_id: team });
  // The document's content is the browser's to change (the embed goes in
  // through the editor): the server wrote nothing into it.
  assert.equal((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", host))?.html ?? "", "");
  // Another sheet, without the header row: numbered columns, every row a record.
  const plain = await sheetToDatabase(owner, fid, { sheet: 1, header: false, parentId: host });
  assert.equal(plain.title, "auftraege – Kunden");
  assert.equal(plain.rows, 2);
  const fields: Field[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", plain.id))!.fields);
  assert.deepEqual(fields.map((f) => f.name), ["Spalte 1", "Spalte 2"]);
  // An empty sheet makes nothing.
  await refused(sheetToDatabase(owner, fid, { sheet: 2, parentId: host }), 400);
  // A CSV: one sheet, named after the file.
  const csv = await file("Städte.csv", "Stadt;Einwohner\nKöln;1084831\n", host);
  const cities = await sheetToDatabase(owner, csv, { parentId: host });
  assert.equal(cities.title, "Städte");
  // A card copied from another page: the database goes below the document
  // it is converted in.
  const elsewhere = await file("anderswo.csv", "A;B\n1;2\n", folder);
  const copied = await sheetToDatabase(owner, elsewhere, { parentId: host });
  assert.equal((await one<{ parent_id: string }>("SELECT parent_id FROM pages WHERE id=?", copied.id))!.parent_id, host);
  // The file itself is as it was.
  assert.deepEqual(readFileSync(join(uploads, fid)), before);
});

test("Convert to table (#790): only who may change the document and create pages there; documents only; not locked; limits; a journal day's at the top", async () => {
  const host = await create("Notizen", "document", folder);
  const fid = await file("liste.csv", "Name;Wert\nA;1\n", host);
  // A viewer reads the file and the document, but changes neither.
  await refused(sheetToDatabase(viewer, fid, { parentId: host }), 403);
  await refused(sheetToDatabase(stranger, fid, { parentId: host }), 403);
  // Not a document, not a page id at all, no such page.
  const database = await create("Datenbank", "database", folder);
  await refused(sheetToDatabase(owner, fid, { parentId: database }), 400);
  await refused(sheetToDatabase(owner, fid, { parentId: "nicht-eine-id" }), 400);
  await refused(sheetToDatabase(owner, fid, { parentId: 42 }), 400);
  await assert.rejects(sheetToDatabase(owner, fid, { parentId: id() }), (e: Error) => e instanceof HttpError && [403, 404].includes(e.status));
  // A locked document takes no embed.
  await run("UPDATE pages SET locked=1 WHERE id=?", host);
  await refused(sheetToDatabase(owner, fid, { parentId: host }), 409);
  await run("UPDATE pages SET locked=0 WHERE id=?", host);
  // The preview's limits as for "As database".
  const previous = process.env.FLOWPLAN_SHEET_PREVIEW_MB;
  process.env.FLOWPLAN_SHEET_PREVIEW_MB = "0.000001";
  try {
    await refused(sheetToDatabase(owner, fid, { parentId: host }), 413);
  } finally {
    if (previous === undefined) delete process.env.FLOWPLAN_SHEET_PREVIEW_MB;
    else process.env.FLOWPLAN_SHEET_PREVIEW_MB = previous;
  }
  const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", host))!.n);
  assert.equal(before, 0, "nothing made by the refused requests");
  // A journal day's table: at the top of its space, as the table's
  // "In Datenbank umwandeln" does.
  const day = await create("2026-11-30");
  await run("UPDATE pages SET journal_date=? WHERE id=?", "2026-11-30", day);
  const dayFile = await file("tag.csv", "A;B\n1;2\n", day);
  const made = await sheetToDatabase(owner, dayFile, { parentId: day });
  assert.equal((await one<{ parent_id: string | null }>("SELECT parent_id FROM pages WHERE id=?", made.id))!.parent_id, null);
});
