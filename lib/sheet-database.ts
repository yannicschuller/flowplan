// Spreadsheets as databases (#779). Flowplan does not edit spreadsheets; a
// sheet becomes a database instead, where records are edited and formulas
// and AI actions work per record. The file itself stays as it is.
//
// - "As database" in the spreadsheet viewer (components/sheet-viewer-dialog.tsx,
//   POST /api/files/<id>/sheet): the shown sheet of an uploaded .csv,
//   .xlsx or .numbers becomes a new database next to the page the file is in – beside
//   it in the page tree (a journal day's file: at the top of its space).
//   The properties are typed by their values (lib/sheet-records.ts
//   sheetDatabase). Offered only to whoever may create a page there
//   (`asDatabase` in the preview's answer); never on published pages,
//   whose preview is a route of its own.
// - The database import of an .xlsx or .numbers (POST
//   /api/pages/<id>/import-sheet): the server reads the workbook
//   (lib/sheet-xlsx.ts, lib/sheet-numbers.ts, the preview's limits),
//   the browser maps the rows like a CSV's (lib/sheet-records.ts
//   sheetRecords, lib/database-csv.ts csvImporter) – after the mapping
//   step that may add properties (lib/import-mapping.ts) – and imports them
//   with rows.import, which checks the rights to the records as for a CSV.
// - "In Tabelle umwandeln" on a spreadsheet card in a document (#790,
//   components/sheet-to-table.tsx): the same request with `parentId`, the
//   document – the database becomes its sub-page (a journal day's: at the
//   top of its space), and the browser embeds it at the card through the
//   editor (a linkedDatabase block in the card's place or below it).
// - "Datei hochladen …" in "Neue Seite" with the kind "Datenbank"
//   (POST /api/import/sheet-database): a .csv, .xlsx or .numbers becomes a new
//   database where the dialog would have made the page; nothing is kept.
import { command } from "./api";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { id, one, run, transaction } from "./db";
import { requirePlaintext } from "./e2ee-server";
import { forEachAsync } from "./each-async";
import { readableFile, type StoredFile } from "./file-access";
import { filePagePlace } from "./file-pages";
import { kindModule, pageModule, requireModule } from "./instance-modules";
import { requireUnlocked } from "./journal-extras";
import { requireMember, requirePage, spaceRole } from "./permissions";
import { requireRecordParent } from "./record-pages";
import { sheetKindOf, type SheetPreview } from "./sheet-files";
import { readSheet, readStoredSheet, sheetPreviewLimit } from "./sheet-preview";
import { sheetDatabase } from "./sheet-records";
import type { Identity, Page, Space, View } from "./types";
import { IMPORT_MAX_ROWS } from "./import-batches";

// Whether this person may create a database in the page's space (the
// checks of page.create, lib/api.ts, which runs them again).
async function requireDatabaseRights(user: Identity, page: Page) {
  await requireMember(user, page.workspace_id, "editor");
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", page.space_id, page.workspace_id);
  if (!space || !["editor", "owner"].includes((await spaceRole(user, space)) || "")) throw new HttpError(403, "Kein Zugriff auf Bereich.");
  // The sheet would be read into a space whose content the server must not see.
  await requirePlaintext(page);
  await requireModule(kindModule("database"));
}

// Where the database of a file's sheet goes, if this person may create a
// page there: beside the file's page.
async function databasePlace(user: Identity, file: StoredFile) {
  const page = await requirePage(user, file.page_id);
  await requireDatabaseRights(user, page);
  const parentId = page.journal_date ? null : page.parent_id;
  const parentRowId = parentId ? page.parent_row_id || null : null;
  if (parentId) {
    const parent = await requirePage(user, parentId, true);
    await requireUnlocked(user, parent);
    if (parentRowId) await requireRecordParent(user, parent, parentRowId);
  }
  return { page, parentId, parentRowId };
}

// "In Tabelle umwandeln" (#790): below the document the card is in, which
// the browser then writes to (the embed) – so the checks of writing to it
// (as lib/api.ts write() for table.toDatabase) and of creating a page in
// its space. A journal day's database goes to the top of its space, as the
// table's does. The file's own page must be readable (readableFile) and in
// plaintext too: its cells end up in the database.
async function documentPlace(user: Identity, file: StoredFile, documentId: string) {
  const page = await requirePage(user, documentId, true);
  await requireUnlocked(user, page);
  if (page.kind !== "document") throw new HttpError(400, "Kein Dokument.");
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireModule(pageModule(page));
  await requireDatabaseRights(user, page);
  if (file.page_id !== page.id) await requirePlaintext(await requirePage(user, file.page_id));
  return { page, parentId: page.journal_date ? null : page.id, parentRowId: null };
}

// Whether "As database" is offered for this file.
export async function canMakeDatabase(user: Identity, file: StoredFile) {
  if (user.apiScope) return false;
  try {
    await databasePlace(user, file);
    return true;
  } catch (e) {
    if (e instanceof HttpError) return false;
    throw e;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bodySchema = (input: unknown) => {
  const b = (input && typeof input === "object" ? input : {}) as { sheet?: unknown; header?: unknown; parentId?: unknown };
  const sheet = Number(b.sheet ?? 0);
  if (b.parentId !== undefined && b.parentId !== null && (typeof b.parentId !== "string" || !UUID.test(b.parentId)))
    throw new HttpError(400, "Ungültige Eingabe.");
  return {
    sheet: Number.isInteger(sheet) && sheet >= 0 ? sheet : 0,
    header: b.header !== false,
    parentId: typeof b.parentId === "string" ? b.parentId.toLowerCase() : null,
  };
};

// The shown sheet as a new database: { id, title, rows, fields, truncated,
// view } – beside the file's page, or below the document `parentId` (#790).
export async function sheetToDatabase(user: Identity, fileId: string, input: unknown) {
  const { sheet, header, parentId } = bodySchema(input);
  const file = await readableFile(user, fileId);
  const place = parentId ? await documentPlace(user, file, parentId) : await databasePlace(user, file);
  // Read before the transaction: unpacking a workbook takes a moment.
  const preview = await readStoredSheet(file, sheet);
  return await createSheetDatabase(
    user,
    {
      workspaceId: place.page.workspace_id,
      spaceId: place.page.space_id,
      ...(place.parentId ? { parentId: place.parentId } : {}),
      ...(place.parentRowId ? { parentRowId: place.parentRowId } : {}),
    },
    file.name,
    preview,
    header,
  );
}

// A sheet as a new database in `place` (page.create's own checks): the
// first row names the properties, typed by their values; the title is the
// file's name, with the sheet's when the workbook has several.
async function createSheetDatabase(
  user: Identity,
  place: { workspaceId: string; spaceId: string; parentId?: string; parentRowId?: string },
  fileName: string,
  preview: SheetPreview,
  header = true,
) {
  if (!preview.rows.some((row) => row.some((cell) => cell.trim())))
    throw new HttpError(400, ct("Dieses Blatt ist leer.", "This sheet is empty."));
  const converted = sheetDatabase(preview.rows, header, (n) => ct(`Spalte ${n}`, `Column ${n}`));
  const base = fileName.replace(/\.(csv|xlsx|numbers)$/i, "").trim() || ct("Tabelle", "Table");
  const sheetName = preview.sheets.length > 1 ? preview.sheets[preview.sheet] : "";
  const title = (sheetName ? `${base} – ${sheetName}` : base).slice(0, 200);
  const view: View = { id: id(), name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [] };
  return await transaction(async () => {
    // Created like any page (rights in the space, modules, the page tree).
    const created = (
      (await command(user, { action: "page.create", ...place, title, kind: "database", databaseKind: "empty" }, true)) as { id: string }
    ).id;
    await run("UPDATE databases SET fields=?,views=?,version=version+1 WHERE page_id=?", JSON.stringify(converted.fields), JSON.stringify([view]), created);
    const now = Date.now();
    await forEachAsync(converted.rows, async (cells, i) =>
      await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", id(), created, JSON.stringify(cells), now + i, user.id, user.id),
    );
    return { id: created, title, rows: converted.rows.length, fields: converted.fields.length, truncated: preview.truncated, view };
  }, user);
}

// A .csv, .xlsx or .numbers chosen in "Neue Seite" with the kind "Datenbank" ("Datei
// hochladen …", #779): a new database of it where the dialog would have
// made the page – in the space, below the page it was opened for – with
// the checks of the file pages (lib/file-pages.ts filePagePlace) and of
// page.create. The file is read in memory, within the preview's limits,
// and not kept. A workbook with several sheets and no `sheet` chosen
// answers with the sheets' names only ({ sheets }), nothing made yet.
export async function uploadedSheetToDatabase(
  user: Identity,
  upload: { name: string; size: number; bytes: () => Promise<Buffer> },
  input: { spaceId: unknown; parentId: unknown; sheet: unknown },
) {
  if (user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
  const place = await filePagePlace(user, { spaceId: input.spaceId, parentId: input.parentId || null }, "database");
  const kind = sheetKindOf(upload.name);
  if (kind !== "csv" && kind !== "xlsx" && kind !== "numbers")
    throw new HttpError(415, ct("Nur CSV-Dateien, Excel-Arbeitsmappen (.xlsx) und Numbers-Dateien.", "CSV files, Excel workbooks (.xlsx) and Numbers files only."));
  const limit = sheetPreviewLimit();
  if (upload.size > limit) {
    const mb = Math.round((limit / 1024 / 1024) * 10) / 10;
    throw new HttpError(413, ct(`Die Datei ist zu groß (höchstens ${mb} MB).`, `The file is too large (at most ${mb} MB).`));
  }
  const chosen = input.sheet === null || input.sheet === undefined || input.sheet === "" ? null : Number(input.sheet);
  const sheet = chosen !== null && Number.isInteger(chosen) && chosen >= 0 ? chosen : 0;
  const preview = await readSheet(await upload.bytes(), upload.name, sheet);
  if (chosen === null && preview.sheets.length > 1) return { sheets: preview.sheets };
  const created = await createSheetDatabase(
    user,
    { workspaceId: place.workspaceId, spaceId: place.spaceId, ...(place.parentId ? { parentId: place.parentId } : {}) },
    upload.name,
    preview,
  );
  return { ...created, spaceId: place.spaceId, parentId: place.parentId };
}

// An .xlsx or .numbers chosen for a database's import: one sheet's cells (the first
// unless `sheet` names another) and the names of all, for the browser to
// map like a CSV. Nothing is kept.
export async function importSheetCells(user: Identity, pageId: string, upload: { name: string; size: number; bytes: () => Promise<Buffer> }, sheet: unknown): Promise<SheetPreview> {
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  if (page.kind !== "database") throw new HttpError(400, "Nur in eine Datenbank.");
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requirePlaintext(page);
  const kind = sheetKindOf(upload.name);
  if (kind !== "xlsx" && kind !== "numbers")
    throw new HttpError(415, ct("Nur Excel-Arbeitsmappen (.xlsx) und Numbers-Dateien.", "Excel workbooks (.xlsx) and Numbers files only."));
  const limit = sheetPreviewLimit();
  if (upload.size > limit) {
    const mb = Math.round((limit / 1024 / 1024) * 10) / 10;
    throw new HttpError(413, ct(`Die Datei ist zu groß (höchstens ${mb} MB).`, `The file is too large (at most ${mb} MB).`));
  }
  const n = Number(sheet ?? 0);
  // As many rows as one import takes (it goes in batches, lib/import-batches.ts).
  return await readSheet(await upload.bytes(), upload.name, Number.isInteger(n) && n >= 0 ? n : 0, IMPORT_MAX_ROWS);
}
