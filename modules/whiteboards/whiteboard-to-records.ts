// Sticky notes → database records (command "whiteboard.toRecords", no AI
// needed): the note's first line becomes the title, further lines the
// record's document, its colour optionally a select option and its author
// optionally a person. The browser then replaces the notes with live record
// cards (modules/whiteboards/whiteboard-cards.ts) or links them – an ordinary board edit,
// so collaborators see it at once and it can be undone.
//
// Idempotent: each record carries an id chosen by the browser; a repeated
// command (retry, double click) finds the record already there and answers
// the same. Only editors of the board who may add records to the database
// use it; values are checked like every edit (validateCellPatch: field
// permissions, options, members). At most WB_AI_LIMITS.batch records per
// command; the browser sends larger selections in batches.
import type { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { database } from "@/modules/databases/database-row";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { validateCellPatch } from "@/modules/databases/database-operations";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { escaped } from "@/modules/document-model/document-server";
import { noteTitle, toRecordsInput } from "./whiteboard-ai";
import type { Identity } from "@/modules/shared/types";

export type ToRecordsResult = { records: { itemId: string; rowId: string; created: boolean }[] };

export async function notesToRecords(user: Identity, raw: Partial<z.input<typeof toRecordsInput>>): Promise<ToRecordsResult> {
  const b = toRecordsInput.parse(raw);
  const board = await requirePage(user, b.pageId, true);
  if (board.kind !== "whiteboard") throw new HttpError(400, "Kein Whiteboard.");
  if (board.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  const db = await requirePage(user, b.databaseId, true);
  if (db.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  if (db.workspace_id !== board.workspace_id) throw new HttpError(404, "Seite nicht gefunden.");
  if (db.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireUnlocked(user, db);
  const fields = (await database(db.id)).fields;
  const title = fields[0];
  if (!title) throw new HttpError(400, "Eigenschaft fehlt.");
  const colorField = b.colorField ? fields.find((f) => f.id === b.colorField && f.type === "select") : undefined;
  if (b.colorField && !colorField) throw new HttpError(400, "Eigenschaft fehlt.");
  const personField = b.personField ? fields.find((f) => f.id === b.personField && f.type === "person") : undefined;
  if (b.personField && !personField) throw new HttpError(400, "Eigenschaft fehlt.");
  const records: ToRecordsResult["records"] = [];
  for (const note of b.records) {
    const [existing] = await orm.select({ page_id: rowsTable.page_id }).from(rowsTable).where(eq(rowsTable.id, note.rowId)).limit(1);
    if (existing?.page_id === db.id) {
      records.push({ itemId: note.itemId, rowId: note.rowId, created: false });
      continue;
    }
    const { title: text, body } = noteTitle(note.text);
    const given = { ...note.cells };
    delete given[title.id];
    if (colorField) {
      const option = note.color ? b.colorOptions?.[note.color] : undefined;
      if (option) given[colorField.id] = option;
    }
    // Authors who are no member of the workspace (any more) stay empty.
    if (
      personField &&
      note.author &&
      (
        await orm
          .select({ one: sql`1` })
          .from(membersTable)
          .where(and(eq(membersTable.workspace_id, db.workspace_id), eq(membersTable.user_id, note.author)))
          .limit(1)
      ).length
    )
      given[personField.id] = note.author;
    const checked = Object.keys(given).length ? (await validateCellPatch(user, db, fields, given)) : {};
    await registeredCommandRunner()(user, { action: "row.create", pageId: db.id, rowId: note.rowId, cells: { ...checked, [title.id]: text } }, true);
    if (body) await replaceRowDocument(note.rowId, body.split(/\n{2,}/).map((p) => `<p>${escaped(p).replace(/\n/g, "<br>")}</p>`).join(""), user.id);
    records.push({ itemId: note.itemId, rowId: note.rowId, created: true });
  }
  return { records };
}
