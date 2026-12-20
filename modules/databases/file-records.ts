// Files as records of a database (#905): a file page moved into a database
// ("In Datenbank verschieben …", modules/databases/page-to-record.ts) and files dropped
// from the device onto a database view (POST /api/upload, purpose
// "record", modules/databases/upload-request.ts). Both put the file into a "Dateien &
// Medien" property of the database:
//
// - `fileField`: this one (it must be a Files property the person may change),
// - else the only Files property the person may change,
// - else, with `createFileField`, a new one ("Dateien"/"Files") – which
//   needs the right to change the database's properties, as database.update.
//   Sent again for the next file it takes the property made for the first.
//
// The record itself is made with row.create (rights, the default record
// template, defaults), so a dropped file and a typed record start alike.
// Its document opens with the file too (#930, #949): a picture, or the
// card of a PDF, player, 3D, HTML, table or Office file – the same stored
// file, no copy; the template's text stays below it. Other files (a zip)
// are in the Files property only.
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { autoDatabaseSnapshot } from "@/modules/databases/database-operations";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { writable } from "@/modules/record-access/page-writable";
import { fileBlock, filePageTitle, type FileBlock } from "@/modules/files/file-blocks";
import { htmlJson, jsonHtml } from "@/modules/document-model/document-server";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

export function documentBlocks(html: string): FileBlock[] {
  const { content } = htmlJson(html);
  return Array.isArray(content) ? content : [];
}

export const MAX_FIELDS = 80;
export type FileFieldChoice = { fileField?: string | null; createFileField?: boolean };

export const fileFieldChoiceSchema = z.object({
  fileField: z.string().min(1).max(100).nullish(),
  createFileField: z.boolean().optional(),
});
// The choice as an upload's form fields send it ("1"/"true").
export const fileFieldChoiceOf = (get: (name: string) => string | undefined): FileFieldChoice =>
  fileFieldChoiceSchema.parse({
    fileField: get("fileField") || null,
    createFileField: ["1", "true"].includes(get("createFileField") ?? ""),
  });

export const storedFields = async (databaseId: string): Promise<Field[]> =>
  JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, databaseId)).limit(1))[0]?.fields || "[]");

// The Files properties of a database the person may change, and whether
// they may add one.
export async function fileFieldOptions(user: Identity, database: Page, fields?: Field[]) {
  const list = fields ?? (await storedFields(database.id));
  const unwritable = await unwritableFieldIds(user, database, list);
  return {
    fileFields: list.filter((f) => f.type === "files" && !unwritable.has(f.id)).map((f) => ({ id: f.id, name: f.name })),
    canAddFileField: (await writable(user, database)) && list.length < MAX_FIELDS,
  };
}

const NO_FILE_FIELD = "Die Datenbank hat keine Dateien-Eigenschaft, die du ändern darfst.";
const CHOOSE_FILE_FIELD = "Wähle die Dateien-Eigenschaft, in die die Datei kommt.";
const CANNOT_ADD = "Du darfst die Eigenschaften dieser Datenbank nicht ändern, also keine Dateien-Eigenschaft erstellen.";

// The property the file goes into (see above). `dryRun`: checks only,
// creates nothing (an upload refused before its file is sent).
export async function resolveFileField(user: Identity, database: Page, choice: FileFieldChoice, dryRun = false): Promise<string> {
  const fields = await storedFields(database.id);
  const { fileFields, canAddFileField } = await fileFieldOptions(user, database, fields);
  if (choice.fileField) {
    if (!fileFields.some((f) => f.id === choice.fileField)) throw new HttpError(400, "Diese Dateien-Eigenschaft gibt es nicht, oder du darfst sie nicht ändern.");
    return choice.fileField;
  }
  if (fileFields.length === 1) return fileFields[0].id;
  if (fileFields.length > 1) throw new HttpError(400, CHOOSE_FILE_FIELD);
  if (!choice.createFileField) throw new HttpError(409, NO_FILE_FIELD);
  if (!canAddFileField) throw new HttpError(403, CANNOT_ADD);
  if (dryRun) return "";
  // A Files property may exist that the person cannot change: a name of its own.
  const base = ct("Dateien", "Files");
  const taken = new Set(fields.map((f) => f.name.trim().toLocaleLowerCase()));
  let name = base;
  for (let n = 2; taken.has(name.toLocaleLowerCase()); n++) name = `${base} ${n}`;
  const field: Field = { id: id(), name, type: "files" };
  await autoDatabaseSnapshot(user, database);
  await orm
    .update(databasesTable)
    .set({ fields: JSON.stringify([...fields, field]), version: sql`${databasesTable.version} + 1` })
    .where(eq(databasesTable.page_id, database.id));
  return field.id;
}

// The block a record's document shows a file with: a picture or a media
// card, as modules/databases/page-to-record.ts's shownFileBlock finds on a file page; a
// file the editor only links (a zip) gets none.
export const shownBlock = (block: FileBlock | null | undefined) => (block && (block.type === "image" || block.type === "media") ? block : null);
export const shownBlockOf = (file: { id: string; name: string; mime: string }) => shownBlock(fileBlock({ url: `/api/files/${file.id}`, name: file.name, type: file.mime }));

// The record's document starts with the file's block (#930), above what
// the record template put there; an empty document keeps an empty line
// below it to write in.
export async function showFileInDocument(user: Identity, rowId: string, block: FileBlock) {
  const [current] = await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, rowId)).limit(1);
  const rest = current?.html ? documentBlocks(current.html) : [];
  const empty = !rest.length || (rest.length === 1 && rest[0].type === "paragraph" && !rest[0].content?.length);
  await replaceRowDocument(rowId, jsonHtml({ type: "doc", content: [block, ...(empty ? [{ type: "paragraph" }] : rest)] }), user.id);
}

// A record for a stored file of the database: titled with the file's name
// without its extension, the file in its Files property, made by row.create.
// `block`: what its document shows the file with – a file page's own block
// (modules/databases/page-to-record.ts), else the editor's block for its type (`mime`).
// Runs inside the upload's transaction (modules/files/page-upload.ts).
export async function createFileRecord(
  user: Identity,
  database: Page,
  file: { id: string; name: string; mime?: string; block?: FileBlock | null },
  choice: FileFieldChoice,
  title = filePageTitle(file.name) || ct("Datei", "File"),
  extra: Row["cells"] = {},
) {
  const fieldId = await resolveFileField(user, database, choice);
  const fields = await storedFields(database.id);
  const titleId = fields[0]?.id || "title";
  const command = registeredCommandRunner();
  const made = await command(
    user,
    { action: "row.create", pageId: database.id, cells: { ...extra, [titleId]: title, [fieldId]: [`/api/files/${file.id}`] } },
    true,
  );
  const { id: rowId } = z.object({ id: z.string() }).parse(made);
  const block = file.block !== undefined ? shownBlock(file.block) : file.mime ? shownBlockOf({ id: file.id, name: file.name, mime: file.mime }) : null;
  if (block) await showFileInDocument(user, rowId, block);
  return { rowId, fileField: fieldId };
}
