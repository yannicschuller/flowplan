// Spreadsheets as databases (#779). Flowplan does not edit spreadsheets; a
// sheet becomes a database instead, where records are edited and formulas
// and AI actions work per record. The file itself stays as it is.
//
// - "As database" in the spreadsheet viewer (modules/viewers/ui/sheet-viewer-dialog.tsx,
//   POST /api/files/<id>/sheet): the shown sheet of an uploaded .csv,
//   .xlsx or .numbers becomes a new database next to the page the file is in – beside
//   it in the page tree (a journal day's file: at the top of its space).
//   The properties are typed by their values (modules/import-export/sheet-records.ts
//   sheetDatabase). Offered only to whoever may create a page there
//   (`asDatabase` in the preview's answer); never on published pages,
//   whose preview is a route of its own.
// - The database import of an .xlsx or .numbers (POST
//   /api/pages/<id>/import-sheet): the server reads the workbook
//   (modules/viewers/sheet-xlsx.ts, modules/files/sheet-numbers.ts, the preview's limits),
//   the browser maps the rows like a CSV's (modules/import-export/sheet-records.ts
//   sheetRecords, modules/databases/database-csv.ts csvImporter) – after the mapping
//   step that may add properties (modules/databases/import-mapping.ts) – and imports them
//   with rows.import, which checks the rights to the records as for a CSV.
// - "In Tabelle umwandeln" on a spreadsheet card in a document (#790,
//   modules/import-export/ui/sheet-to-table.tsx): the same request with `parentId`, the
//   document – the database becomes its sub-page (a journal day's: at the
//   top of its space), and the browser embeds it at the card through the
//   editor (a linkedDatabase block in the card's place or below it).
// - "Datei hochladen …" in "Neue Seite" with the kind "Datenbank"
//   (POST /api/import/sheet-database): a .csv, .xlsx or .numbers becomes a new
//   database where the dialog would have made the page; nothing is kept.
import { z } from "zod";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { eq, sql } from "drizzle-orm";
import { id, transaction } from "@/modules/platform/db";
import { databasePlace, canMakeDatabase, requireDatabaseRights } from "@/modules/files/sheet-database-place";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { requirePlaintext } from "@/modules/auth/e2ee-server";
import { forEachAsync } from "@/modules/shared/each-async";
import { readableFile, type StoredFile } from "@/modules/files/file-access";
import { filePagePlace } from "@/modules/databases/file-pages";
import { pageModule, requireModule } from "@/modules/feature-modules/instance-modules";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { requirePage } from "@/modules/workspaces/permissions";
import { sheetKindOf, type SheetPreview } from "@/modules/files/sheet-files";
import { readSheet, readStoredSheet, sheetPreviewLimit } from "@/modules/viewers/sheet-preview";
import { sheetDatabase } from "./sheet-records";
import type { Identity, View } from "@/modules/shared/types";
import { IMPORT_MAX_ROWS } from "@/modules/databases/import-batches";

export { canMakeDatabase };

// "In Tabelle umwandeln" (#790): below the document the card is in, which
// the browser then writes to (the embed) – so the checks of writing to it
// (as modules/api/api.ts write() for table.toDatabase) and of creating a page in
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
  if (!file.page_id) throw new HttpError(404, "Seite nicht gefunden.");
  if (file.page_id !== page.id) await requirePlaintext(await requirePage(user, file.page_id));
  return { page, parentId: page.journal_date ? null : page.id, parentRowId: null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const parentPageId = z.string().regex(UUID).nullish();
const sheetIndex = z.transform((value) => {
  const sheet = Number(value ?? 0);
  return Number.isInteger(sheet) && sheet >= 0 ? sheet : 0;
});
const sheetRequest = z.custom<{ sheet?: unknown; header?: unknown; parentId?: unknown }>(
  (value) => z.util.isObject(value) || Array.isArray(value),
);
const bodySchema = z.transform((input) => {
  const b = sheetRequest.safeParse(input).data ?? {};
  const sheet = sheetIndex.parse(b.sheet);
  const parentId = parentPageId.safeParse(b.parentId);
  if (!parentId.success) throw new HttpError(400, "Ungültige Eingabe.");
  return { sheet, header: b.header !== false, parentId: parentId.data?.toLowerCase() ?? null };
});

// The shown sheet as a new database: { id, title, rows, fields, truncated,
// view } – beside the file's page, or below the document `parentId` (#790).
export async function sheetToDatabase(user: Identity, fileId: string, input: z.input<typeof bodySchema>) {
  const { sheet, header, parentId } = bodySchema.parse(input);
  const file = await readableFile(user, fileId);
  const place = parentId ? await documentPlace(user, file, parentId) : await databasePlace(user, file);
  // Read before the transaction: unpacking a workbook takes a moment.
  const preview = await readStoredSheet(file, sheet);
  return await createSheetDatabase(
    user,
    {
      workspaceId: place.page.workspace_id,
      spaceId: place.page.space_id,
      ...(!!place.parentId && { parentId: place.parentId }),
      ...(!!place.parentRowId && { parentRowId: place.parentRowId }),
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
    const result = await registeredCommandRunner()(user, { action: "page.create", ...place, title, kind: "database", databaseKind: "empty" }, true);
    const { id: created } = z.object({ id: z.string() }).parse(result);
    const db = databasesTable;
    await orm
      .update(db)
      .set({ fields: JSON.stringify(converted.fields), views: JSON.stringify([view]), version: sql`${db.version} + 1` })
      .where(eq(db.page_id, created));
    const now = Date.now();
    await forEachAsync(converted.rows, async (cells, i) =>
      await orm.insert(rowsTable).values({ id: id(), page_id: created, cells: JSON.stringify(cells), position: now + i, created_by: user.id, updated_by: user.id }),
    );
    return { id: created, title, rows: converted.rows.length, fields: converted.fields.length, truncated: preview.truncated, view };
  }, user);
}

// A .csv, .xlsx or .numbers chosen in "Neue Seite" with the kind "Datenbank" ("Datei
// hochladen …", #779): a new database of it where the dialog would have
// made the page – in the space, below the page it was opened for – with
// the checks of the file pages (modules/databases/file-pages.ts filePagePlace) and of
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
  const chosen = input.sheet === null || input.sheet === undefined || input.sheet === "" ? null : sheetIndex.parse(input.sheet);
  const preview = await readSheet(await upload.bytes(), upload.name, chosen ?? 0);
  if (chosen === null && preview.sheets.length > 1) return { sheets: preview.sheets };
  const created = await createSheetDatabase(
    user,
    { workspaceId: place.workspaceId, spaceId: place.spaceId, ...(!!place.parentId && { parentId: place.parentId }) },
    upload.name,
    preview,
  );
  return { ...created, spaceId: place.spaceId, parentId: place.parentId };
}

// An .xlsx or .numbers chosen for a database's import: one sheet's cells (the first
// unless `sheet` names another) and the names of all, for the browser to
// map like a CSV. Nothing is kept.
export async function importSheetCells(user: Identity, pageId: string, upload: { name: string; size: number; bytes: () => Promise<Buffer> }, sheet: z.input<typeof sheetIndex>): Promise<SheetPreview> {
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
  const n = sheetIndex.parse(sheet);
  // As many rows as one import takes (it goes in batches, modules/databases/import-batches.ts).
  return await readSheet(await upload.bytes(), upload.name, n, IMPORT_MAX_ROWS);
}
