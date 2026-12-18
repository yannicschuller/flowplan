// "In Seite verschieben …" in My tasks (#969): a task goes to another
// document or database – chosen with the move picker (modules/tasks/ui/my-task-
// move-dialog.tsx, modules/database-model/move-targets.ts) from the row's menu or a click on
// its source label. Not to be mixed up with "Verschieben nach …" (#864),
// which changes the due date.
//
//   document → document: the task item – with its line, state, due date,
//     person, repeat rule, notes and subtasks – leaves its document (as
//     "Aufgabe löschen", modules/tasks/doc-task-remove.ts) and joins the task list at
//     the end of the other one (modules/tasks/task-append.ts).
//   document → database: a new record (row.create: rights, field defaults,
//     template, automations) – the line without the person's mention as
//     its title, the due date in the database's due date property, the
//     person in its first person property, a closed task done (its status's
//     first "done" option or its checkbox); notes and subtasks become the
//     record's document. Then the task leaves its document.
//   database → document: a task item made of the record – title, due date,
//     person (its assignee, #998), done – at the end of the document; the record
//     goes to the database's trash (row.delete).
//
// Everything runs in the command's one transaction with the checks of the
// commands it stands for: edit rights on both sides, no locked pages, no
// journal behind a PIN not entered, never an encrypted space (the server
// cannot read or write those). #1037: a journal is a destination as well –
// "Heute (Journal)": the task goes to today's day of the journal (in the
// person's time zone, `today`/`zone`), the day made the way opening the
// journal makes it (journal.roll with `write`, as "Journal · heute" of
// "Aufgabe hinzufügen" does, modules/tasks/personal-tasks.ts addToJournal), then
// checked like any document. Only while the journal is on (instance and
// workspace, modules/feature-modules/workspace-modules.ts). The answer carries `undo`; task.move.undo
// ("Rückgängig") takes the task or record out of the destination again and
// puts the original back exactly where it was (the removed node at its
// path, the record out of the trash).
import { z } from "zod";
import { Node as PMNode } from "@tiptap/pm/model";
import { and, eq, isNull } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { pageRole, requireMember, requirePage } from "@/modules/workspaces/permissions";
import { lockedPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { writable } from "@/modules/capture/capture";
import { rewriteDocument } from "@/modules/document-model/document-rewrite";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { removedTaskSchema, syncDocTasks, writableTaskDocument, sameTaskLine } from "@/modules/tasks/doc-tasks";
import { removeTaskAt, restoreTask, taskItemPath, nodeAtPath, type RemovedTask } from "@/modules/tasks/doc-task-remove";
import { appendTask, taskItemJson } from "@/modules/tasks/task-append";
import { collectTasks, notesHtml, TITLE_MAX } from "@/modules/tasks/tasks-to-database";
import type { JsonNode } from "@/modules/tasks/tasks-to-database-schema";
import { doneRule, dueDates, dueField, isDone, recordDueField, shownDue, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { cellText } from "@/modules/shared/cell-text";
import { newBlockId, validBlockId } from "@/modules/document-model/block-ids";
import { statusAttrs } from "@/modules/document-model/task-status";
import { moveTargets, type MoveTarget } from "@/modules/database-model/move-targets";
import { TASK_TEXT_MAX } from "@/modules/tasks/task-text-max";
import { journalTargetProblem } from "@/modules/tasks/my-task-target";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { validZone } from "@/modules/shared/date-values";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Field, Identity, Page, Row, Space as BareSpace, View } from "@/modules/shared/types";

type Space = BareSpace & { encrypted?: number };

const uuid = z.uuid();
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const taskMoveInput = z.object({
  source: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("task"),
      pageId: uuid,
      rowId: uuid.nullable().optional(),
      index: z.number().int().min(0).max(5000),
      text: z.string().max(TASK_TEXT_MAX),
    }),
    z.object({ kind: z.literal("record"), pageId: uuid, rowId: uuid }),
  ]),
  // The document or database it goes to – or a journal: its today's day (#1037).
  targetId: uuid,
  // The person's today and time zone (IANA), for a journal: which day is today.
  today: DAY.optional(),
  zone: z.string().max(100).optional(),
});
// What "Rückgängig" needs (the answer's `undo`, sent back unchanged).
export const taskMoveUndoInput = z.object({
  // Where the task came from: its document (and record) and what was taken out …
  from: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("task"), pageId: uuid, rowId: uuid.nullable().optional(), removed: removedTaskSchema }),
    // … or the record that went to the trash.
    z.object({ kind: z.literal("record"), pageId: uuid, rowId: uuid }),
  ]),
  // Where it went: the task item (by its block id) or the new record.
  to: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("task"), pageId: uuid, blockId: z.string().min(1).max(64) }),
    z.object({ kind: z.literal("record"), pageId: uuid, rowId: uuid }),
  ]),
});
export type TaskMoveUndo = z.infer<typeof taskMoveUndoInput>;

const refusedTarget = () => new HttpError(400, "Dorthin lässt sich die Aufgabe nicht verschieben.");
const encryptedRefused = () =>
  new HttpError(409, "Aufgaben in verschlüsselten Bereichen lassen sich nicht verschieben – der Server kann ihren Inhalt nicht lesen.");
const changed = () => new HttpError(409, "Die Aufgabe wurde inzwischen geändert. Bitte neu laden.");

type Database = { fields: Field[]; settings: DatabaseSettings | undefined; views: View[] };
async function databaseOf(pageId: string): Promise<Database> {
  const [raw] = await orm.select({ fields: databasesTable.fields, settings: databasesTable.settings, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  if (!raw) throw new HttpError(404, "Datenbank nicht gefunden.");
  let views: View[] = [];
  try {
    const parsed = raw.views ? JSON.parse(raw.views) : [];
    if (Array.isArray(parsed)) views = parsed;
  } catch {}
  return { fields: JSON.parse(raw.fields), settings: raw.settings ? JSON.parse(raw.settings) : undefined, views };
}
// A database counts for My tasks: it knows "done" (a status or checkbox).
const holdsTasks = (db: Database) => !!doneRule(db.fields, db.settings);

// The destination, checked: a document or a task database the person may
// write to, unlocked, not encrypted, in the source's workspace.
async function checkTarget(user: Identity, targetId: string, workspaceId: string, command: CommandRunner, day?: { today?: string; zone?: string }): Promise<Page> {
  // Whole page rows go to the permission checks: raw, so no column is left out.
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", targetId);
  if (page?.kind === "journal" && day) return await checkTarget(user, await journalToday(user, page, workspaceId, day, command), workspaceId, command);
  if (!page || page.workspace_id !== workspaceId || page.synced) throw refusedTarget();
  if (await isEncryptedPage(page)) throw encryptedRefused();
  await requirePage(user, page.id, true);
  if (page.locked) throw new HttpError(409, "Dieses Ziel ist gesperrt.");
  await requireUnlocked(user, page);
  if (page.kind === "database") {
    if (!(await writable(user, page)) || !holdsTasks(await databaseOf(page.id))) throw refusedTarget();
  } else if (page.kind !== "document") throw refusedTarget();
  return page;
}

// The person's today: in their time zone when it is a valid one, else the
// day they sent; neither: the server's (UTC).
export function todayIn(zone: string | undefined, today: string | undefined) {
  if (zone && validZone(zone)) return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return today || new Date().toISOString().slice(0, 10);
}

const journalRollResult = z.object({ dayId: z.string().optional(), trashed: z.boolean().optional() });
const createdRow = z.object({ id: z.string() });

// Today's day of a journal as a destination (#1037): the journal checked
// as "Journal · heute" checks it (journalTargetProblem: writable, not
// locked, no PIN pending, not encrypted) and switched on, then the day made
// the way opening the journal makes it – also when today's day is in the
// trash (a fresh one, as addToJournal). Returns the day's id.
async function journalToday(user: Identity, journal: Page, workspaceId: string, day: { today?: string; zone?: string }, command: CommandRunner): Promise<string> {
  const problem = await journalTargetProblem(user, journal, workspaceId);
  if (problem === "encrypted") throw encryptedRefused();
  if (problem === "locked") throw new HttpError(409, "Dieses Ziel ist gesperrt.");
  if (problem || (await moduleOffIn("journal", workspaceId))) throw refusedTarget();
  const zone = day.zone && validZone(day.zone) ? day.zone : undefined;
  const today = todayIn(zone, day.today);
  const roll = async (recreate: boolean) => {
    const result = await command(user, { action: "journal.roll", pageId: journal.id, date: today, write: true, recreate, ...(!!zone && { zone }) }, true);
    return journalRollResult.parse(result);
  };
  let rolled = await roll(false);
  if (rolled.trashed) rolled = await roll(true);
  if (!rolled.dayId) throw refusedTarget();
  return rolled.dayId;
}

// "Heute (Journal)" in the picker (#1037): one destination per journal the
// person may write in (as "Journal · heute" offers them), its value
// "journal:<id>", first in the list – only while the journal is on. With
// several journals the label names the journal. Disabled when the task is
// already in today's day of that journal (`exclude`).
async function journalTargets(user: Identity, workspaceId: string, spaces: Space[], exclude: string | null, today: string): Promise<MoveTarget[]> {
  if (await moduleOffIn("journal", workspaceId)) return [];
  const { taskTargetJournals } = await import("@/modules/tasks/my-task-target");
  const open = new Set(spaces.map((s) => s.id));
  const journals = [];
  for (const j of await taskTargetJournals(user, workspaceId)) {
    const [page] = await orm.select({ space_id: pagesTable.space_id }).from(pagesTable).where(eq(pagesTable.id, j.id)).limit(1);
    if (page?.space_id && open.has(page.space_id)) journals.push(j);
  }
  const out: MoveTarget[] = [];
  for (const j of journals) {
    const title = j.title || ct("Journal", "Journal");
    const label = journals.length > 1 ? ct(`Heute (${title})`, `Today (${title})`) : ct("Heute (Journal)", "Today (journal)");
    const [day] = exclude
      ? await orm.select({ id: pagesTable.id }).from(pagesTable).where(and(eq(pagesTable.parent_id, j.id), eq(pagesTable.journal_date, today), isNull(pagesTable.deleted_at))).limit(1)
      : [];
    out.push({ value: `journal:${j.id}`, label, path: [j.space, title].filter(Boolean), level: 0, kind: "journal", ...(!!day && day.id === exclude && { disabled: true }) });
  }
  return out;
}

// Spaces of the same name told apart (#1037): someone else's space gets its
// owner's name ("Privat (Ben)"), so two "Privat" rows are no puzzle.
async function spaceLabels(user: Identity, spaces: Space[]): Promise<Space[]> {
  const count = new Map<string, number>();
  for (const s of spaces) count.set(s.name, (count.get(s.name) || 0) + 1);
  const out: Space[] = [];
  for (const s of spaces) {
    const [owner] =
      (count.get(s.name) || 0) > 1 && s.owner_id !== user.id ? await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, s.owner_id)).limit(1) : [];
    out.push(owner?.name ? { ...s, name: `${s.name} (${owner.name})` } : s);
  }
  return out;
}

// The picker's destinations (task.moveTargets): the tree of what the
// person sees (modules/database-model/move-targets.ts) without encrypted spaces; only
// documents and task databases the person may write to can be chosen, the
// rest is shown for orientation. `exclude`: the task's own page (nothing to move there).
export async function taskMoveTargets(user: Identity, workspaceId: string, exclude: string | null, day: { today?: string; zone?: string } = {}): Promise<MoveTarget[]> {
  await requireMember(user, workspaceId);
  // #1037: only what the person can see – the spaces of their sidebar
  // (modules/workspaces/space-order.ts visibleSpaces) and the pages they may open. Before,
  // every space and page of the workspace was listed (greyed out), other
  // members' private spaces and their pages ("Aufgaben") among them.
  const { visibleSpaces } = await import("@/modules/workspaces/space-order");
  // Whole space and page rows go to moveTargets() and pageRole(): raw.
  const visible: Space[] = await visibleSpaces(user, workspaceId);
  const spaces = await spaceLabels(user, visible.filter((s) => !s.deleted_at && !s.encrypted));
  const open = new Set(spaces.map((s) => s.id));
  const pages: Page[] = [];
  for (const p of await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0", workspaceId))
    if (open.has(p.space_id) && (await pageRole(user, p))) pages.push(p);
  const locked = await lockedPageIds(user, workspaceId);
  const allowed = new Set<string>();
  for (const page of pages) {
    if (page.id === exclude || page.locked || locked.has(page.id)) continue;
    if (page.kind === "document") {
      const role = await pageRole(user, page);
      if ((role === "editor" || role === "owner") && user.apiScope !== "read") allowed.add(`page:${page.id}`);
    } else if (page.kind === "database" && (await writable(user, page)) && holdsTasks(await databaseOf(page.id))) allowed.add(`page:${page.id}`);
  }
  const journals = await journalTargets(user, workspaceId, spaces, exclude, todayIn(day.zone, day.today));
  return [...journals, ...moveTargets({ spaces, pages, untitled: ct("Ohne Titel", "Untitled") }).map((o) => (allowed.has(o.value) ? o : { ...o, disabled: true }))];
}

// The index of the task item with this block id (document order), or -1.
function indexOfBlock(doc: PMNode, blockId: string) {
  let index = -1,
    found = -1;
  doc.descendants((node) => {
    if (found >= 0) return false;
    if (node.type.name === "taskItem") {
      index++;
      if (node.attrs.blockId === blockId) found = index;
    }
    return true;
  });
  return found;
}

async function rewrite(user: Identity, page: Page, rowId: string | null, change: (doc: PMNode) => PMNode | null, afterCommit: (() => void)[]) {
  const result = await rewriteDocument(page.id, rowId, user.id, change);
  if (!result) throw changed();
  await syncDocTasks(user, page, rowId, result.ydoc);
  afterCommit.push(result.publish);
}

type TaskTransfer = { item?: PMNode; removed?: RemovedTask };

export async function moveMyTask(user: Identity, raw: Parameters<CommandRunner>[1], afterCommit: (() => void)[], command: CommandRunner) {
  const { source, targetId, today, zone } = taskMoveInput.parse(raw);
  const day = { today, zone };
  if (source.kind === "task") {
    const rowId = source.rowId || null;
    const page = await writableTaskDocument(user, source.pageId, rowId);
    if (await isEncryptedPage(page)) throw encryptedRefused();
    const target = await checkTarget(user, targetId, page.workspace_id, command, day);
    if (target.id === page.id && !rowId) throw refusedTarget();
    // Out of its document; the item as it was, with a block id to find it by.
    const transfer: TaskTransfer = {};
    await rewrite(
      user,
      page,
      rowId,
      (doc) => {
        const path = taskItemPath(doc, source.index);
        const found = path && nodeAtPath(doc, path);
        if (!found || !sameTaskLine(found, source.text)) throw changed();
        const out = removeTaskAt(doc, source.index, () => true);
        if (!out) throw changed();
        transfer.item = found;
        transfer.removed = out.removed;
        return out.doc;
      },
      afterCommit,
    );
    const { item, removed } = transfer;
    if (!item || !removed) throw changed();
    const from = { kind: "task" as const, pageId: page.id, rowId, removed };
    if (target.kind === "document") {
      const json: JsonNode = item.toJSON();
      const blockId = validBlockId(json.attrs?.blockId) || newBlockId();
      json.attrs = { ...json.attrs, blockId };
      await rewrite(user, target, null, (doc) => appendTask(doc, doc.type.schema, json), afterCommit);
      return { target: { id: target.id, kind: "document" as const, title: target.title }, undo: { from, to: { kind: "task" as const, pageId: target.id, blockId } } };
    }
    // Into a database: one record.
    const db = await databaseOf(target.id);
    const hidden = await hiddenFieldsFor(user, target, db.fields);
    const shown = (f: Field | undefined) => (f && !hidden.has(f.id) ? f : undefined);
    const title = db.fields[0];
    if (!title) throw new HttpError(400, "Eigenschaft fehlt.");
    const person = shown(db.fields.find((f) => f.type === "person"));
    const itemJson: JsonNode = item.toJSON();
    const [task] = collectTasks({ type: "doc", content: [{ type: "taskList", content: [itemJson] }] }, !!person);
    const cells: Row["cells"] = { [title.id]: task.title.slice(0, TITLE_MAX) };
    const rule = doneRule(db.fields, db.settings);
    if (rule && shown(rule.field) && task.closed) cells[rule.field.id] = rule.field.type === "checkbox" ? true : rule.values[0];
    const due = shown(dueField(db.fields, db.settings));
    if (due && task.due) cells[due.id] = task.due;
    const assignee = task.assignees[0];
    if (person && assignee && (await orm.select({ user_id: membersTable.user_id }).from(membersTable).where(and(eq(membersTable.workspace_id, target.workspace_id), eq(membersTable.user_id, assignee))).limit(1)).length) cells[person.id] = [assignee];
    const row = createdRow.parse(await command(user, { action: "row.create", pageId: target.id, cells }, true));
    // Notes and subtasks: the record's document.
    const rest = (itemJson.content || []).slice(itemJson.content?.[0]?.type === "paragraph" ? 1 : 0);
    if (rest.length) await replaceRowDocument(row.id, notesHtml(rest), user.id);
    return { target: { id: target.id, kind: "database" as const, title: target.title }, undo: { from, to: { kind: "record" as const, pageId: target.id, rowId: row.id } } };
  }

  // A record into a document.
  const { page: db, row } = await requireRow(user, source.pageId, source.rowId, true);
  if (await isEncryptedPage(db)) throw encryptedRefused();
  const target = await checkTarget(user, targetId, db.workspace_id, command, day);
  if (target.kind !== "document") throw refusedTarget();
  const { fields, settings, views } = await databaseOf(db.id);
  const hidden = await hiddenFieldsFor(user, db, fields);
  const shown = (f: Field | undefined) => (f && !hidden.has(f.id) ? f : undefined);
  const encoded = z.string().safeParse(row.cells);
  const cells: Row["cells"] = encoded.success ? JSON.parse(encoded.data) : row.cells;
  const title = shown(fields[0]) ? cellText(cells[fields[0].id]).replace(/\s+/g, " ").trim() : "";
  // The date My tasks shows (a range's end, or its start while the end is empty, #1295).
  const dueProp = recordDueField(shownDue(dueDates(fields, settings, views), (f) => !!shown(f)), cells);
  const date = dueProp && z.string().safeParse(cells[dueProp.id]).data;
  const due = date && /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : null;
  const rule = doneRule(fields, settings);
  const done = !!rule && !!shown(rule.field) && isDone(rule, cells);
  const personProp = shown(fields.find((f) => f.type === "person"));
  const value = personProp ? cells[personProp.id] : undefined;
  const people: readonly unknown[] = Array.isArray(value) ? value : [value];
  const firstPerson = people.find((v): v is string => !!v && z.string().safeParse(v).success);
  const assignee = firstPerson
    ? ((
        await orm
          .select({ id: usersTable.id, name: usersTable.name })
          .from(usersTable)
          .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
          .where(and(eq(usersTable.id, firstPerson), eq(membersTable.workspace_id, target.workspace_id)))
          .limit(1)
      )[0])
    : null;
  const blockId = newBlockId();
  const json = taskItemJson(title ? [{ type: "text", text: title }] : [], { due, assignee });
  json.attrs = { ...json.attrs, blockId, ...(done && statusAttrs("done")) };
  await rewrite(user, target, null, (doc) => appendTask(doc, doc.type.schema, json), afterCommit);
  await command(user, { action: "row.delete", pageId: db.id, rowId: row.id }, true);
  return {
    target: { id: target.id, kind: "document" as const, title: target.title },
    undo: { from: { kind: "record" as const, pageId: db.id, rowId: row.id }, to: { kind: "task" as const, pageId: target.id, blockId } },
  };
}

// "Rückgängig": out of the destination, the original back.
export async function undoMoveMyTask(user: Identity, raw: Parameters<CommandRunner>[1], afterCommit: (() => void)[], command: CommandRunner) {
  const { from, to } = taskMoveUndoInput.parse(raw);
  if (to.kind === "task") {
    const page = await writableTaskDocument(user, to.pageId, null);
    await rewrite(
      user,
      page,
      null,
      (doc) => {
        const index = indexOfBlock(doc, to.blockId);
        const out = index < 0 ? null : removeTaskAt(doc, index, () => true);
        if (!out) throw new HttpError(409, "Die Aufgabe lässt sich nicht mehr zurückholen – das Dokument wurde inzwischen geändert.");
        return out.doc;
      },
      afterCommit,
    );
  } else {
    const [row] = await orm.select({ created_by: rowsTable.created_by }).from(rowsTable).where(and(eq(rowsTable.id, to.rowId), eq(rowsTable.page_id, to.pageId))).limit(1);
    // Only the record this move made (and still there).
    if (row) {
      if (row.created_by !== user.id) throw new HttpError(403, "Dieser Eintrag ist für dich schreibgeschützt.");
      await command(user, { action: "row.delete", pageId: to.pageId, rowId: to.rowId }, true);
    }
  }
  if (from.kind === "task") {
    const rowId = from.rowId || null;
    const page = await writableTaskDocument(user, from.pageId, rowId);
    await rewrite(
      user,
      page,
      rowId,
      (doc) => {
        const next = restoreTask(doc, from.removed);
        if (!next) throw new HttpError(409, "Die Aufgabe lässt sich nicht mehr zurückholen – das Dokument wurde inzwischen geändert.");
        return next;
      },
      afterCommit,
    );
  } else await command(user, { action: "row.trash.restore", trashId: from.rowId }, true);
  return { ok: true };
}
