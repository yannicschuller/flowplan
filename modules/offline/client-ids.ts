// Ids chosen by the device for content created offline (#370): a page made
// without a connection gets its id on the device, so what is made in it
// meanwhile – records of a new database, sub-pages, a picture on a new page –
// can refer to it before the server has it. The server takes such an id
// only when it is a UUID nobody uses yet; the same page sent again (a retry
// after a lost answer, also once the Idempotency-Key expired after a day
// offline) is recognised by its creator and place and created once. The id
// of an upload made offline is the upload's (modules/databases/upload-request.ts
// claimFileId).
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { rowTrashTable } from "@/modules/platform/db-schema/row-trash";
import { notebookSheetsTable } from "@/modules/platform/db-schema/notebook-sheets";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import { SHEET_ID } from "@/modules/shared/notebook-paper";

const uuid = z.string().uuid();
const rowIds = z.array(uuid).max(1000);
const sheet = z.string().regex(SHEET_ID);

// A page id from the device. `existing`: this person created this page here
// already (the same request again) – nothing is created a second time.
export async function claimPageId(user: Identity, workspaceId: string, spaceId: string, raw: Parameters<typeof uuid.parse>[0]): Promise<{ id: string; existing: boolean }> {
  const pid = uuid.parse(raw).toLowerCase();
  const [page] = await orm
    .select({ workspace_id: pagesTable.workspace_id, space_id: pagesTable.space_id, created_by: pagesTable.created_by })
    .from(pagesTable)
    .where(eq(pagesTable.id, pid))
    .limit(1);
  if (!page) return { id: pid, existing: false };
  if (page.workspace_id === workspaceId && page.space_id === spaceId && page.created_by === user.id) return { id: pid, existing: true };
  throw new HttpError(409, "Diese Kennung ist bereits vergeben.");
}

// Whether a row with this id exists in the table.
type IdTable = typeof rowsTable | typeof rowTrashTable | typeof notebookSheetsTable;
async function taken(table: IdTable, rowId: string) {
  return (await orm.select({ one: sql`1` }).from(table).where(eq(table.id, rowId)).limit(1)).length > 0;
}

// The ids of a template's example records (one per record, all new).
export async function claimRowIds(raw: Parameters<typeof rowIds.parse>[0], count: number): Promise<string[]> {
  const ids = rowIds.parse(raw).map((v) => v.toLowerCase());
  if (ids.length !== count || new Set(ids).size !== ids.length) throw new HttpError(400, "Die Kennungen der Einträge passen nicht zur Vorlage.");
  for (const rid of ids)
    if ((await taken(rowsTable, rid)) || (await taken(rowTrashTable, rid)))
      throw new HttpError(409, "Diese Kennung ist bereits vergeben.");
  return ids;
}

// The first sheet of a new notebook: its handwriting was drawn offline under this id.
export async function claimSheetId(raw: Parameters<typeof sheet.parse>[0]): Promise<string> {
  const sid = sheet.parse(raw);
  if (await taken(notebookSheetsTable, sid)) throw new HttpError(409, "Diese Kennung ist bereits vergeben.");
  return sid;
}
