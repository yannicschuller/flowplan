// "In Seite verschieben …" in My tasks (#969): a task goes to another
// document or database – chosen with the move picker (components/my-task-
// move-dialog.tsx, lib/move-targets.ts) from the row's menu or a click on
// its source label. Not to be mixed up with "Verschieben nach …" (#864),
// which changes the due date.
//
//   document → document: the task item – with its line, state, due date,
//     person, repeat rule, notes and subtasks – leaves its document (as
//     "Aufgabe löschen", lib/doc-task-remove.ts) and joins the task list at
//     the end of the other one (lib/task-append.ts).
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
// cannot read or write those). The answer carries `undo`; task.move.undo
// ("Rückgängig") takes the task or record out of the destination again and
// puts the original back exactly where it was (the removed node at its
// path, the record out of the trash).
import { z } from "zod";
import { Node as PMNode } from "@tiptap/pm/model";
import { all, one } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { requirePage } from "./permissions";
import { lockedPageIds, requireUnlocked } from "./journal-extras";
import { isEncryptedPage } from "./e2ee-server";
import { writable } from "./capture";
import { rewriteDocument, rewriteSchema } from "./document-rewrite";
import { stateHtml } from "./document-server";
import { prosemirrorJSONToYDoc } from "y-prosemirror";
import { replaceRowDocument, requireRow } from "./row-documents";
import { syncDocTasks, writableTaskDocument, sameTaskLine } from "./doc-tasks";
import { removeTaskAt, restoreTask, taskItemPath, nodeAtPath, type RemovedTask } from "./doc-task-remove";
import { appendTask, taskItemJson } from "./task-append";
import { collectTasks, type JsonNode } from "./tasks-to-database";
import { doneRule, dueField, isDone } from "./database-settings-schema";
import { hiddenFieldsFor } from "./field-access";
import { cellText } from "./cell-text";
import { newBlockId, validBlockId } from "./block-ids";
import { taskStatusAttrs } from "./task-status";
import { moveTargets, type MoveTarget } from "./move-targets";
import { TASK_TEXT_MAX } from "./task-text-max";
import type { Field, Identity, Page, Space as BareSpace } from "./types";

type Space = BareSpace & { encrypted?: number };
// lib/api.ts lazily (it imports this module).
const api = () => import("./api");

const uuid = z.uuid();
const TITLE_MAX = 1000;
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
  // The document or database it goes to.
  targetId: uuid,
});
const removedSchema = z.object({
  path: z.array(z.number().int().min(0).max(100_000)).min(1).max(64),
  node: z.record(z.string(), z.unknown()).refine((node) => JSON.stringify(node).length <= 200_000, { message: "too large" }),
  placeholder: z.boolean().optional(),
});
// What "Rückgängig" needs (the answer's `undo`, sent back unchanged).
export const taskMoveUndoInput = z.object({
  // Where the task came from: its document (and record) and what was taken out …
  from: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("task"), pageId: uuid, rowId: uuid.nullable().optional(), removed: removedSchema }),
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

type Database = { fields: Field[]; settings: Record<string, unknown> | undefined };
async function databaseOf(pageId: string): Promise<Database> {
  const raw = await one<{ fields: string; settings: string | null }>("SELECT fields,settings FROM databases WHERE page_id=?", pageId);
  if (!raw) throw new HttpError(404, "Datenbank nicht gefunden.");
  return { fields: JSON.parse(raw.fields) as Field[], settings: raw.settings ? JSON.parse(raw.settings) : undefined };
}
// A database counts for My tasks: it knows "done" (a status or checkbox).
const holdsTasks = (db: Database) => !!doneRule(db.fields, db.settings as never);

// The destination, checked: a document or a task database the person may
// write to, unlocked, not encrypted, in the source's workspace.
async function checkTarget(user: Identity, targetId: string, workspaceId: string): Promise<Page> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", targetId);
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

// The picker's destinations (task.moveTargets): the workspace's tree
// (lib/move-targets.ts) without encrypted spaces; only documents and task
// databases the person may write to can be chosen, the rest is shown for
// orientation. `exclude`: the task's own page (nothing to move there).
export async function taskMoveTargets(user: Identity, workspaceId: string, exclude: string | null): Promise<MoveTarget[]> {
  const { requireMember } = await import("./permissions");
  await requireMember(user, workspaceId);
  const spaces = (await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", workspaceId)).filter((s) => !s.encrypted);
  const open = new Set(spaces.map((s) => s.id));
  const pages = (
    await all<Page>(
      "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0",
      workspaceId,
    )
  ).filter((p) => open.has(p.space_id));
  const locked = await lockedPageIds(user, workspaceId);
  const allowed = new Set<string>();
  const { pageRole } = await import("./permissions");
  for (const page of pages) {
    if (page.id === exclude || page.locked || locked.has(page.id)) continue;
    if (page.kind === "document") {
      const role = await pageRole(user, page);
      if ((role === "editor" || role === "owner") && user.apiScope !== "read") allowed.add(`page:${page.id}`);
    } else if (page.kind === "database" && (await writable(user, page)) && holdsTasks(await databaseOf(page.id))) allowed.add(`page:${page.id}`);
  }
  return moveTargets({ spaces, pages, untitled: ct("Ohne Titel", "Untitled") }).map((o) => (allowed.has(o.value) ? o : { ...o, disabled: true }));
}

// The record's document from a task's notes and subtasks (HTML).
function notesHtml(nodes: JsonNode[]) {
  const ydoc = prosemirrorJSONToYDoc(rewriteSchema(), { type: "doc", content: nodes }, "default");
  try {
    return stateHtml(ydoc);
  } finally {
    ydoc.destroy();
  }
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

async function rewrite(user: Identity, page: Page, rowId: string | null, change: (doc: PMNode) => PMNode | null, afterCommit: (() => unknown)[]) {
  const result = await rewriteDocument(page.id, rowId, user.id, change);
  if (!result) throw changed();
  await syncDocTasks(user, page, rowId, result.ydoc);
  afterCommit.push(result.publish);
}

export async function moveMyTask(user: Identity, raw: unknown, afterCommit: (() => unknown)[]) {
  const { source, targetId } = taskMoveInput.parse(raw);
  const { command } = await api();
  if (source.kind === "task") {
    const rowId = source.rowId || null;
    const page = await writableTaskDocument(user, source.pageId, rowId);
    if (await isEncryptedPage(page)) throw encryptedRefused();
    const target = await checkTarget(user, targetId, page.workspace_id);
    if (target.id === page.id && !rowId) throw refusedTarget();
    // Out of its document; the item as it was, with a block id to find it by.
    let item: PMNode | null = null;
    let removed: RemovedTask | null = null;
    await rewrite(
      user,
      page,
      rowId,
      (doc) => {
        const path = taskItemPath(doc, source.index);
        const found = path && nodeAtPath(doc, path);
        if (!found || !sameTaskLine(found, source.text)) throw changed();
        item = found;
        const out = removeTaskAt(doc, source.index, () => true);
        if (!out) throw changed();
        removed = out.removed;
        return out.doc;
      },
      afterCommit,
    );
    const moved = item as unknown as PMNode;
    const from = { kind: "task" as const, pageId: page.id, rowId, removed: removed as unknown as RemovedTask };
    if (target.kind === "document") {
      const json = moved.toJSON() as JsonNode;
      const blockId = validBlockId(json.attrs?.blockId) || newBlockId();
      json.attrs = { ...json.attrs, blockId };
      await rewrite(user, target, null, (doc) => appendTask(doc, doc.type.schema, json as never), afterCommit);
      return { target: { id: target.id, kind: "document" as const, title: target.title }, undo: { from, to: { kind: "task" as const, pageId: target.id, blockId } } };
    }
    // Into a database: one record.
    const db = await databaseOf(target.id);
    const hidden = await hiddenFieldsFor(user, target, db.fields);
    const shown = (f: Field | undefined) => (f && !hidden.has(f.id) ? f : undefined);
    const title = db.fields[0];
    if (!title) throw new HttpError(400, "Eigenschaft fehlt.");
    const person = shown(db.fields.find((f) => f.type === "person"));
    const itemJson = moved.toJSON() as JsonNode;
    const [task] = collectTasks({ type: "doc", content: [{ type: "taskList", content: [itemJson] }] }, !!person);
    const cells: Record<string, unknown> = { [title.id]: task.title.slice(0, TITLE_MAX) };
    const rule = doneRule(db.fields, db.settings as never);
    if (rule && shown(rule.field) && task.closed) cells[rule.field.id] = rule.field.type === "checkbox" ? true : rule.values[0];
    const due = shown(dueField(db.fields, db.settings as never));
    if (due && task.due) cells[due.id] = task.due;
    const assignee = task.assignees[0];
    if (person && assignee && (await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", target.workspace_id, assignee))) cells[person.id] = [assignee];
    const row = (await command(user, { action: "row.create", pageId: target.id, cells }, true)) as { id: string };
    // Notes and subtasks: the record's document.
    const rest = (itemJson.content || []).slice(itemJson.content?.[0]?.type === "paragraph" ? 1 : 0);
    if (rest.length) await replaceRowDocument(row.id, notesHtml(rest), user.id);
    return { target: { id: target.id, kind: "database" as const, title: target.title }, undo: { from, to: { kind: "record" as const, pageId: target.id, rowId: row.id } } };
  }

  // A record into a document.
  const { page: db, row } = await requireRow(user, source.pageId, source.rowId, true);
  if (await isEncryptedPage(db)) throw encryptedRefused();
  const target = await checkTarget(user, targetId, db.workspace_id);
  if (target.kind !== "document") throw refusedTarget();
  const { fields, settings } = await databaseOf(db.id);
  const hidden = await hiddenFieldsFor(user, db, fields);
  const shown = (f: Field | undefined) => (f && !hidden.has(f.id) ? f : undefined);
  const cells = (typeof row.cells === "string" ? JSON.parse(row.cells) : row.cells) as Record<string, unknown>;
  const title = shown(fields[0]) ? cellText(cells[fields[0].id]).replace(/\s+/g, " ").trim() : "";
  const dueProp = shown(dueField(fields, settings as never));
  const due = dueProp && typeof cells[dueProp.id] === "string" && /^\d{4}-\d{2}-\d{2}/.test(String(cells[dueProp.id])) ? String(cells[dueProp.id]).slice(0, 10) : null;
  const rule = doneRule(fields, settings as never);
  const done = !!rule && !!shown(rule.field) && isDone(rule, cells);
  const personProp = shown(fields.find((f) => f.type === "person"));
  const value = personProp ? cells[personProp.id] : undefined;
  const firstPerson = (Array.isArray(value) ? value : [value]).find((v): v is string => typeof v === "string" && !!v);
  const assignee = firstPerson
    ? await one<{ id: string; name: string }>("SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE u.id=? AND m.workspace_id=?", firstPerson, target.workspace_id)
    : null;
  const blockId = newBlockId();
  const json = taskItemJson(title ? [{ type: "text", text: title }] : [], { due, assignee }) as JsonNode;
  json.attrs = { ...json.attrs, blockId, ...(done ? taskStatusAttrs({ checked: false }, "done") : {}) };
  await rewrite(user, target, null, (doc) => appendTask(doc, doc.type.schema, json as never), afterCommit);
  await command(user, { action: "row.delete", pageId: db.id, rowId: row.id }, true);
  return {
    target: { id: target.id, kind: "document" as const, title: target.title },
    undo: { from: { kind: "record" as const, pageId: db.id, rowId: row.id }, to: { kind: "task" as const, pageId: target.id, blockId } },
  };
}

// "Rückgängig": out of the destination, the original back.
export async function undoMoveMyTask(user: Identity, raw: unknown, afterCommit: (() => unknown)[]) {
  const { from, to } = taskMoveUndoInput.parse(raw);
  const { command } = await api();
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
    const row = await one<{ created_by: string | null }>("SELECT created_by FROM rows WHERE id=? AND page_id=?", to.rowId, to.pageId);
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
