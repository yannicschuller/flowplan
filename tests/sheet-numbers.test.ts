// Apple Numbers files (.numbers, #790) wherever an .xlsx works: the reader
// (modules/files/sheet-numbers.ts – sheets, text, numbers, dates, booleans, formulas'
// saved values, empty cells, a table not at A1, the caps), its guard before
// SheetJS (zip bombs counted by their real bytes, Snappy bombs, entry
// counts, other zips, corrupt and password-protected files), and the ways
// in: the preview route, "As database", "Convert to table", the database
// import, "Neue Seite" → Datenbank → upload, and the search text. The
// Numbers files are written by SheetJS at test time
// (tests/helpers/numbers.fixture.ts); the crafted zips by yazl.
import { test } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipFile } from "yazl";
import type { Identity } from "../modules/shared/types";
import { NUMBERS_BOOK, numbersFile } from "./helpers/numbers.fixture";
import { createdResult } from "./helpers/created-result";

const dir = mkdtempSync(join(tmpdir(), "flowplan-sheet-numbers-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { all, one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { readableFile } = await import("../modules/files/file-access");
const { readSheet, sheetPreviewResponse } = await import("../modules/viewers/sheet-preview");
const { NUMBERS_LIMITS, isoDate, numbersCellText, numbersRows, numbersText, readNumbers, snappyLength } = await import("../modules/files/sheet-numbers");
const { canMakeDatabase, importSheetCells, sheetToDatabase, uploadedSheetToDatabase } = await import("../modules/import-export/sheet-database");
const { sheetRecords } = await import("../modules/import-export/sheet-records");
const files = await import("../modules/files/sheet-files");
const { fileBlock } = await import("../modules/files/file-blocks");
const { HttpError } = await import("../modules/platform/http-error");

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
const doc = await create("Haushalt", "document", folder);
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
async function file(name: string, content: Buffer, page = doc) {
  const fid = id();
  writeFileSync(join(uploads, fid), content);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, name, "application/vnd.apple.numbers", content.length, owner.id);
  return fid;
}
const refused = async (promise: Promise<unknown>, status: number | number[]) =>
  await assert.rejects(promise, (e) => e instanceof HttpError && [status].flat().includes(e.status));

async function zip(entries: Record<string, Buffer>, options: { compress?: boolean } = {}) {
  const z = new ZipFile();
  for (const [name, content] of Object.entries(entries)) z.addBuffer(content, name, { compress: options.compress ?? true });
  z.end();
  const chunks: Buffer[] = [];
  for await (const chunk of z.outputStream) {
    if (!Buffer.isBuffer(chunk)) throw new TypeError("Expected ZIP bytes");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
// An IWA file of one Snappy chunk: [0, length (3 bytes), varint, ops].
function iwa(ops: number[], declared: number) {
  const varint: number[] = [];
  for (let n = declared; ; n = Math.floor(n / 128)) {
    if (n < 128) {
      varint.push(n);
      break;
    }
    varint.push((n % 128) | 0x80);
  }
  const body = Buffer.from([...varint, ...ops]);
  return Buffer.concat([Buffer.from([0, body.length & 255, (body.length >> 8) & 255, (body.length >> 16) & 255]), body]);
}
// A literal "a", then `copies` back references of 64 bytes each (3 bytes
// apiece: about 21 times their size unpacked).
const snappyBomb = (copies: number) => iwa([0x00, 0x61, ...Array.from({ length: copies }, () => [0xfe, 0x01, 0x00]).flat()], 1 + copies * 64);

const BUDGET = [
  ["Posten", "Betrag", "Datum", "Termin", "Bezahlt", "Notiz"],
  ["Miete", "1200.5", "2026-01-15", "2026-01-15 09:30", "TRUE", "monatlich"],
  ["Strom", "3.25", "2026-02-01", "", "FALSE"],
  [],
  ["Summe", "1203.75", "", "", "", "=kein Formel"],
];

test("names: .numbers is a spreadsheet the viewer shows, with its own kind; an upload becomes a sheet card", () => {
  assert.equal(files.sheetKindOf("Haushalt.numbers"), "numbers");
  assert.equal(files.sheetKindOf(" HAUSHALT.NUMBERS "), "numbers");
  assert.equal(files.isPreviewableSheet("Haushalt.numbers"), true);
  assert.equal(files.isSheetName("Haushalt.numbers"), true);
  assert.equal(files.sheetKindOf("numbers.txt"), null);
  const url = "/api/files/0b8e2a52-4d3c-4f7e-9a51-3f0c1b2d4e5f";
  assert.deepEqual(fileBlock({ url, name: "Haushalt.numbers", type: "application/vnd.apple.numbers" }), {
    type: "media",
    attrs: { src: url, kind: "sheet", title: "Haushalt.numbers", display: "full" },
  });
  assert.equal(fileBlock({ url, name: "Haushalt.numbers", type: "application/x-iwork-numbers-sffnumbers" }).attrs?.kind, "sheet");
});

test("the reader: sheets, text, numbers, a formula's saved value, dates with and without time, booleans, empty cells, a table not at A1", async () => {
  const budget = await readNumbers(NUMBERS_BOOK, 0);
  assert.deepEqual(budget.sheets, ["Budget", "Kunden"]);
  assert.equal(budget.sheet, 0);
  assert.deepEqual(budget.rows, BUDGET);
  assert.equal(budget.columns, 6);
  assert.equal(budget.truncated, false);
  const customers = await readNumbers(NUMBERS_BOOK, 1);
  assert.equal(customers.sheet, 1);
  assert.deepEqual(customers.rows, [[], [], ["", "", "Name", "Seit"], ["", "", "Acme", "2023-03-15"]]);
  // A sheet beyond the last: the last one.
  assert.equal((await readNumbers(NUMBERS_BOOK, 9)).sheet, 1);
  // Through readSheet, by the name.
  const preview = await readSheet(NUMBERS_BOOK, "Haushalt.numbers", 1);
  assert.equal(preview.kind, "numbers");
  assert.deepEqual(preview.limits, { rows: files.SHEET_MAX_ROWS, columns: files.SHEET_MAX_COLUMNS });
  // The table at C3 becomes records with their header (modules/import-export/sheet-records.ts trimSheet).
  assert.deepEqual(sheetRecords(preview.rows), { columns: ["Name", "Seit"], rows: [{ Name: "Acme", Seit: "2023-03-15" }] });
});

test("cells and dates as the .xlsx preview writes them", () => {
  assert.equal(numbersCellText({ t: "n", v: -3 }), "-3");
  assert.equal(numbersCellText({ t: "n", v: Number.NaN }), "");
  assert.equal(numbersCellText({ t: "b", v: true }), "TRUE");
  assert.equal(numbersCellText({ t: "e", v: 0 }), "#ERROR!");
  assert.equal(numbersCellText({ t: "z" }), "");
  assert.equal(numbersCellText(null), "");
  assert.equal(isoDate(new Date(Date.UTC(2026, 10, 20))), "2026-11-20");
  assert.equal(isoDate(new Date(Date.UTC(2026, 10, 20, 14, 30))), "2026-11-20 14:30");
  assert.equal(isoDate(new Date(Date.UTC(2026, 10, 20, 14, 30, 5))), "2026-11-20 14:30:05");
  assert.equal(isoDate(new Date(Number.NaN)), "");
  // A crafted table claiming millions of rows: only the rows that exist are visited.
  const sparse: { t: string; v: unknown }[][] = [];
  sparse[3_000_000] = [{ t: "s", v: "far" }];
  sparse[0] = [{ t: "s", v: "near" }];
  assert.deepEqual(numbersRows(sparse), { rows: [["near"]], columns: 1, truncated: true });
});

test("caps: rows and columns cut and said so", async () => {
  const wide = numbersFile([{ name: "Breit", rows: Array.from({ length: 6 }, (_, r) => Array.from({ length: 5 }, (_, c) => `${r}:${c}`)) }]);
  const read = await readNumbers(wide, 0, { ...NUMBERS_LIMITS, rows: 4, columns: 3 });
  assert.equal(read.rows.length, 4);
  assert.ok(read.rows.every((row) => row.length === 3));
  assert.equal(read.truncated, true);
  assert.equal((await readNumbers(wide, 0)).truncated, false);
});

test("the guard: zip and Snappy bombs refused by their real size before SheetJS; entry counts; encrypted and password-protected files", async () => {
  const zeros = Buffer.alloc(4 * 1024 * 1024);
  const small = { ...NUMBERS_LIMITS, entryBytes: 1024 * 1024, totalBytes: 2 * 1024 * 1024, iwaBytes: 1024 * 1024, iwaDataBytes: 1024 * 1024 };
  // One entry over its cap (declared size).
  await refused(readNumbers(await zip({ "Index/Document.iwa": zeros }), 0, small), 413);
  // A picture-sized entry beside the document: counted, over the total.
  await refused(readNumbers(await zip({ "Index/Document.iwa": snappyBomb(1), "Data/a.bin": zeros.subarray(0, 900_000), "Data/b.bin": zeros.subarray(0, 900_000), "Data/c.bin": zeros.subarray(0, 900_000) }), 0, small), 413);
  // A header that lies about the size: the bytes are counted, not the header.
  const honest = await zip({ "Index/Document.iwa": zeros }, { compress: true });
  const lying = Buffer.from(honest);
  const cd = lying.lastIndexOf(Buffer.from("PK\x01\x02", "latin1"));
  lying.writeUInt32LE(100, cd + 24);
  const local = lying.indexOf(Buffer.from("PK\x03\x04", "latin1"));
  lying.writeUInt32LE(100, local + 22);
  await refused(readNumbers(lying, 0, small), [413, 422]);
  // Too many entries.
  const many: Parameters<typeof zip>[0] = { "Index/Document.iwa": snappyBomb(1) };
  for (let i = 0; i < 30; i++) many[`Data/${i}.png`] = Buffer.from([i]);
  await refused(readNumbers(await zip(many), 0, { ...NUMBERS_LIMITS, entries: 20 }), 413);
  // A Snappy stream that unpacks to far more than the .iwa holds.
  const bomb = snappyBomb(20_000);
  assert.ok(bomb.length < 70_000);
  assert.equal(snappyLength(bomb, Infinity), 1 + 20_000 * 64);
  await refused(readNumbers(await zip({ "Index/Document.iwa": bomb }), 0, small), 413);
  assert.throws(() => snappyLength(bomb, 1024 * 1024), (e) => e instanceof HttpError && e.status === 413);
  // Snappy that SheetJS would refuse: a reference before the start, a wrong length.
  assert.throws(() => snappyLength(iwa([0xfe, 0x01, 0x00], 64), Infinity));
  assert.throws(() => snappyLength(iwa([0x00, 0x61], 2), Infinity));
  await refused(readNumbers(await zip({ "Index/Document.iwa": iwa([0x00, 0x61], 2) }), 0), 422);
  // Password protection (an .iwpv2 part) and encrypted entries.
  await refused(readNumbers(await zip({ "Index/Document.iwa": snappyBomb(1), ".iwpv2": Buffer.from("x") }), 0), 415);
  const encrypted = Buffer.from(await zip({ "Index/Document.iwa": snappyBomb(1) }));
  encrypted.writeUInt16LE(encrypted.readUInt16LE(8) | 1, 6);
  const central = encrypted.lastIndexOf(Buffer.from("PK\x01\x02", "latin1"));
  encrypted.writeUInt16LE(encrypted.readUInt16LE(central + 8) | 1, central + 8);
  await refused(readNumbers(encrypted, 0), [415, 422]);
});

test("not a Numbers file: other zips, other bytes, a corrupt document – refused cleanly", async () => {
  // An Excel workbook or OpenDocument file named .numbers: no Numbers document.
  await refused(readNumbers(await zip({ "[Content_Types].xml": Buffer.from("<Types/>"), "xl/workbook.xml": Buffer.from("<workbook/>") }), 0), 415);
  await refused(readNumbers(await zip({ "META-INF/manifest.xml": Buffer.from("<manifest/>"), "content.xml": Buffer.from("<x/>") }), 0), 415);
  // An old Numbers '09 file (XML, no IWA).
  await refused(readNumbers(await zip({ "index.xml.gz": deflateRawSync(Buffer.from("<x/>")) }), 0), 415);
  await refused(readNumbers(Buffer.from("not a zip at all"), 0), 415);
  await refused(readNumbers(Buffer.from("PK\x03\x04 broken", "latin1"), 0), 415);
  // Valid Snappy, but no Numbers messages inside.
  await refused(readNumbers(await zip({ "Index/Document.iwa": iwa([0x0c, 1, 2, 3, 4], 4) }), 0), 422);
  // A cut-off file.
  await refused(readNumbers(NUMBERS_BOOK.subarray(0, NUMBERS_BOOK.length - 100), 0), [415, 422]);
});

test("the preview route: the download's permissions; .numbers read, the preview's size limit", async () => {
  const fid = await file("Haushalt 2026.numbers", NUMBERS_BOOK);
  const stored = await readableFile(owner, fid);
  const res = await sheetPreviewResponse(new Request(`http://x/api/files/${fid}/sheet?sheet=1`), stored);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  const body = z.object({ kind: z.string(), sheets: z.array(z.string()), sheet: z.number() }).parse(await res.json());
  assert.equal(body.kind, "numbers");
  assert.deepEqual(body.sheets, ["Budget", "Kunden"]);
  assert.equal(body.sheet, 1);
  // A viewer of the workspace reads it as the download; a stranger does not.
  assert.equal((await readableFile(viewer, fid)).id, fid);
  await refused(readableFile(stranger, fid), [403, 404]);
  const previous = process.env.FLOWPLAN_SHEET_PREVIEW_MB;
  process.env.FLOWPLAN_SHEET_PREVIEW_MB = "0.01";
  try {
    await refused(sheetPreviewResponse(new Request(`http://x/api/files/${fid}/sheet`), stored), 413);
  } finally {
    if (previous === undefined) delete process.env.FLOWPLAN_SHEET_PREVIEW_MB;
    else process.env.FLOWPLAN_SHEET_PREVIEW_MB = previous;
  }
  // A .numbers that is something else: 415 with a message, not a crash.
  const fake = await file("Fake.numbers", Buffer.from("hello"));
  await refused(sheetPreviewResponse(new Request(`http://x/api/files/${fake}/sheet`), await readableFile(owner, fake)), 415);
});

test("As database and Convert to table: the shown sheet as a typed database, the file unchanged", async () => {
  const fid = await file("Haushalt 2026.numbers", NUMBERS_BOOK);
  const before = readFileSync(join(uploads, fid));
  const stored = await readableFile(owner, fid);
  assert.equal(await canMakeDatabase(owner, stored), true);
  assert.equal(await canMakeDatabase(viewer, stored), false);
  await refused(sheetToDatabase(viewer, fid, {}), 403);

  const made = await sheetToDatabase(owner, fid, { sheet: 0 });
  assert.equal(made.title, "Haushalt 2026 – Budget");
  assert.equal(made.rows, 3);
  const page = (await one<{ kind: string; parent_id: string | null }>("SELECT kind,parent_id FROM pages WHERE id=?", made.id))!;
  assert.deepEqual(page, { kind: "database", parent_id: folder });
  const rawFields = (await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", made.id))!.fields;
  const fields = z.array(z.object({ id: z.string(), name: z.string(), type: z.string() })).parse(JSON.parse(rawFields));
  assert.deepEqual(
    fields.map((f) => [f.name, f.type]),
    [
      ["Posten", "text"],
      ["Betrag", "number"],
      ["Datum", "date"],
      ["Termin", "date"],
      ["Bezahlt", "checkbox"],
      ["Notiz", "text"],
    ],
  );
  const rowCells = z.record(z.string(), z.json());
  const cells = (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", made.id)).map((r) => rowCells.parse(JSON.parse(r.cells)));
  assert.deepEqual(
    cells.map((c) => [c.title, c[fields[1].id], c[fields[2].id], c[fields[3].id], c[fields[4].id], c[fields[5].id]]),
    [
      ["Miete", 1200.5, "2026-01-15", "2026-01-15T09:30", true, "monatlich"],
      ["Strom", 3.25, "2026-02-01", undefined, false, undefined],
      ["Summe", 1203.75, undefined, undefined, false, "=kein Formel"],
    ],
  );
  // The table at C3, as a sub-page of the document (#790 "In Tabelle umwandeln").
  const table = await sheetToDatabase(owner, fid, { sheet: 1, parentId: doc });
  assert.equal(table.title, "Haushalt 2026 – Kunden");
  assert.equal(table.rows, 1);
  assert.equal((await one<{ parent_id: string }>("SELECT parent_id FROM pages WHERE id=?", table.id))!.parent_id, doc);
  assert.deepEqual(readFileSync(join(uploads, fid)), before);
});

test("the database import and Neue Seite → Datenbank → upload take .numbers; nothing of the file is kept", async () => {
  const database = await create("Ausgaben", "database", folder);
  const upload = (name: string, bytes = NUMBERS_BOOK) => ({ name, size: bytes.length, bytes: async () => bytes });
  const first = await importSheetCells(owner, database, upload("Haushalt.numbers"), undefined);
  assert.equal(first.kind, "numbers");
  assert.deepEqual(first.rows, BUDGET);
  assert.equal((await importSheetCells(owner, database, upload("Haushalt.numbers"), "1")).sheet, 1);
  await refused(importSheetCells(viewer, database, upload("Haushalt.numbers"), 0), 403);
  await refused(importSheetCells(owner, database, upload("Haushalt.numbers", Buffer.from("nope")), 0), 415);
  await refused(importSheetCells(owner, database, upload("Haushalt.pages"), 0), 415);

  const filesBefore = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files"))!.n);
  assert.deepEqual(await uploadedSheetToDatabase(owner, upload("Haushalt 2026.numbers"), { spaceId: team, parentId: folder, sheet: null }), { sheets: ["Budget", "Kunden"] });
  const made = await uploadedSheetToDatabase(owner, upload("Haushalt 2026.numbers"), { spaceId: team, parentId: folder, sheet: "1" });
  if (!("id" in made)) throw new Error("Expected a database for the chosen sheet");
  assert.equal(made.title, "Haushalt 2026 – Kunden");
  assert.equal(made.rows, 1);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files"))!.n), filesBefore);
});

test("the search text: every sheet's cells", async () => {
  const text = await numbersText(NUMBERS_BOOK, 100_000);
  assert.match(text, /^Budget\n/);
  assert.match(text, /Miete\t1200\.5\t2026-01-15/);
  assert.match(text, /Kunden\nName\tSeit\nAcme\t2023-03-15/);
  assert.equal((await numbersText(NUMBERS_BOOK, 10)).length, 10);
  // Picked up by the search's text extraction like an .xlsx (modules/files/file-text.ts).
  const fid = await file("Suche.numbers", NUMBERS_BOOK);
  const broken = await file("Kaputt.numbers", Buffer.from("nope"));
  const { extractPendingFileTexts } = await import("../modules/files/file-text");
  while (await extractPendingFileTexts()) {}
  const stored = await one<{ text: string; status: string }>("SELECT text,status FROM file_texts WHERE file_id=?", fid);
  assert.equal(stored?.status, "ok");
  assert.match(stored!.text, /Acme/);
  assert.equal((await one<{ status: string }>("SELECT status FROM file_texts WHERE file_id=?", broken))?.status, "error");
});
