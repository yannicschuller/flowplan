// Files as records of a database (#905): a file page moved into a database
// ("In Datenbank verschieben …", lib/page-to-record.ts) and files dropped
// from the device onto a database view (POST /api/upload, purpose
// "record", lib/upload-request.ts). Both put the file into a "Dateien &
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
import { z } from "zod";
import { id, one, run } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { autoDatabaseSnapshot } from "./database-operations";
import { unwritableFieldIds } from "./field-access";
import { writable } from "./capture";
import { filePageTitle } from "./file-blocks";
import type { Field, Identity, Page } from "./types";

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

export const storedFields = async (databaseId: string) =>
  JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", databaseId))?.fields || "[]") as Field[];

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
const CANNOT_ADD = "Du darfst die Eigenschaften dieser Datenbank nicht ändern, also keine Dateien-Eigenschaft anlegen.";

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
  await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify([...fields, field]), database.id);
  return field.id;
}

// A record for a stored file of the database: titled with the file's name
// without its extension, the file in its Files property, made by row.create.
// Runs inside the upload's transaction (lib/page-upload.ts).
export async function createFileRecord(
  user: Identity,
  database: Page,
  file: { id: string; name: string },
  choice: FileFieldChoice,
  title = filePageTitle(file.name) || ct("Datei", "File"),
  extra: Record<string, unknown> = {},
) {
  const fieldId = await resolveFileField(user, database, choice);
  const fields = await storedFields(database.id);
  const titleId = fields[0]?.id || "title";
  // Late import: lib/api.ts imports this module's users.
  const { command } = await import("./api");
  const made = (await command(
    user,
    { action: "row.create", pageId: database.id, cells: { ...extra, [titleId]: title, [fieldId]: [`/api/files/${file.id}`] } },
    true,
  )) as { id: string };
  return { rowId: made.id, fileField: fieldId };
}
