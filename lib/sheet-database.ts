// Spreadsheets as databases (#779). Flowplan does not edit spreadsheets; a
// sheet becomes a database instead, where records are edited and formulas
// and AI actions work per record. The file itself stays as it is.
//
// - "As database" in the spreadsheet viewer (components/sheet-viewer-dialog.tsx,
//   POST /api/files/<id>/sheet): the shown sheet of an uploaded .csv or
//   .xlsx becomes a new database next to the page the file is in – beside
//   it in the page tree (a journal day's file: at the top of its space).
//   The properties are typed by their values (lib/sheet-records.ts
//   sheetDatabase). Offered only to whoever may create a page there
//   (`asDatabase` in the preview's answer); never on published pages,
//   whose preview is a route of its own.
// - The database import of an .xlsx (POST /api/pages/<id>/import-sheet):
//   the server reads the workbook (lib/sheet-xlsx.ts, the preview's limits),
//   the browser maps the rows like a CSV's (lib/sheet-records.ts
//   sheetRecords, lib/database-csv.ts csvImporter) and imports them with
//   rows.import, which checks the rights to the records as for a CSV.
import { command } from "./api";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { id, one, run, transaction } from "./db";
import { requirePlaintext } from "./e2ee-server";
import { forEachAsync } from "./each-async";
import { readableFile, type StoredFile } from "./file-access";
import { kindModule, requireModule } from "./instance-modules";
import { requireUnlocked } from "./journal-extras";
import { requireMember, requirePage, spaceRole } from "./permissions";
import { requireRecordParent } from "./record-pages";
import { sheetKindOf, type SheetPreview } from "./sheet-files";
import { readSheet, readStoredSheet, sheetPreviewLimit } from "./sheet-preview";
import { sheetDatabase } from "./sheet-records";
import type { Identity, Space, View } from "./types";

// Where the database of a file's sheet goes, if this person may create a
// page there: the checks of page.create (lib/api.ts), which runs them again.
async function databasePlace(user: Identity, file: StoredFile) {
  const page = await requirePage(user, file.page_id);
  await requireMember(user, page.workspace_id, "editor");
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", page.space_id, page.workspace_id);
  if (!space || !["editor", "owner"].includes((await spaceRole(user, space)) || "")) throw new HttpError(403, "Kein Zugriff auf Bereich.");
  // The sheet would be read into a space whose content the server must not see.
  await requirePlaintext(page);
  await requireModule(kindModule("database"));
  const parentId = page.journal_date ? null : page.parent_id;
  const parentRowId = parentId ? page.parent_row_id || null : null;
  if (parentId) {
    const parent = await requirePage(user, parentId, true);
    await requireUnlocked(user, parent);
    if (parentRowId) await requireRecordParent(user, parent, parentRowId);
  }
  return { page, parentId, parentRowId };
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

const bodySchema = (input: unknown) => {
  const b = (input && typeof input === "object" ? input : {}) as { sheet?: unknown; header?: unknown };
  const sheet = Number(b.sheet ?? 0);
  return { sheet: Number.isInteger(sheet) && sheet >= 0 ? sheet : 0, header: b.header !== false };
};

// The shown sheet as a new database: { id, title, rows, fields }.
export async function sheetToDatabase(user: Identity, fileId: string, input: unknown) {
  const { sheet, header } = bodySchema(input);
  const file = await readableFile(user, fileId);
  const place = await databasePlace(user, file);
  // Read before the transaction: unpacking a workbook takes a moment.
  const preview = await readStoredSheet(file, sheet);
  if (!preview.rows.some((row) => row.some((cell) => cell.trim())))
    throw new HttpError(400, ct("Dieses Blatt ist leer.", "This sheet is empty."));
  const converted = sheetDatabase(preview.rows, header, (n) => ct(`Spalte ${n}`, `Column ${n}`));
  const base = file.name.replace(/\.(csv|xlsx)$/i, "").trim() || ct("Tabelle", "Table");
  const sheetName = preview.sheets.length > 1 ? preview.sheets[preview.sheet] : "";
  const title = (sheetName ? `${base} – ${sheetName}` : base).slice(0, 200);
  const view: View = { id: id(), name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [] };
  return await transaction(async () => {
    // Created like any page (rights in the space, modules, the page tree).
    const created = (
      (await command(
        user,
        {
          action: "page.create",
          workspaceId: place.page.workspace_id,
          spaceId: place.page.space_id,
          ...(place.parentId ? { parentId: place.parentId } : {}),
          ...(place.parentRowId ? { parentRowId: place.parentRowId } : {}),
          title,
          kind: "database",
          databaseKind: "empty",
        },
        true,
      )) as { id: string }
    ).id;
    await run("UPDATE databases SET fields=?,views=?,version=version+1 WHERE page_id=?", JSON.stringify(converted.fields), JSON.stringify([view]), created);
    const now = Date.now();
    await forEachAsync(converted.rows, async (cells, i) =>
      await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", id(), created, JSON.stringify(cells), now + i, user.id, user.id),
    );
    return { id: created, title, rows: converted.rows.length, fields: converted.fields.length, truncated: preview.truncated };
  }, user);
}

// An .xlsx chosen for a database's import: one sheet's cells (the first
// unless `sheet` names another) and the names of all, for the browser to
// map like a CSV. Nothing is kept.
export async function importSheetCells(user: Identity, pageId: string, upload: { name: string; size: number; bytes: () => Promise<Buffer> }, sheet: unknown): Promise<SheetPreview> {
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  if (page.kind !== "database") throw new HttpError(400, "Nur in eine Datenbank.");
  if (page.locked) throw new HttpError(409, "Diese Seite ist gesperrt.");
  await requirePlaintext(page);
  if (sheetKindOf(upload.name) !== "xlsx")
    throw new HttpError(415, ct("Nur Excel-Arbeitsmappen (.xlsx).", "Excel workbooks (.xlsx) only."));
  const limit = sheetPreviewLimit();
  if (upload.size > limit) {
    const mb = Math.round((limit / 1024 / 1024) * 10) / 10;
    throw new HttpError(413, ct(`Die Datei ist zu groß (höchstens ${mb} MB).`, `The file is too large (at most ${mb} MB).`));
  }
  const n = Number(sheet ?? 0);
  return await readSheet(await upload.bytes(), upload.name, Number.isInteger(n) && n >= 0 ? n : 0);
}
