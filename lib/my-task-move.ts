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
// cannot read or write those). #1037: a journal is a destination as well –
// "Heute (Journal)": the task goes to today's day of the journal (in the
// person's time zone, `today`/`zone`), the day made the way opening the
// journal makes it (journal.roll with `write`, as "Journal · heute" of
// "Aufgabe hinzufügen" does, lib/personal-tasks.ts addToJournal), then
// checked like any document. Only while the journal is on (instance and
// workspace, lib/workspace-modules.ts). The answer carries `undo`; task.move.undo
// ("Rückgängig") takes the task or record out of the destination again and
// puts the original back exactly where it was (the removed node at its
// path, the record out of the trash).
import { z } from "zod";
import { Node as PMNode } from "@tiptap/pm/model";
import { titleForReaders } from "./link-labels-server";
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
import { doneRule, dueDates, dueField, isDone, recordDueField, shownDue } from "./database-settings-schema";
import { hiddenFieldsFor } from "./field-access";
import { newBlockId, validBlockId } from "./block-ids";
import { taskStatusAttrs } from "./task-status";
import { moveTargets, type MoveTarget } from "./move-targets";
import { TASK_TEXT_MAX } from "./task-text-max";
import { journalTargetProblem } from "./my-task-target";
import { moduleOffIn } from "./workspace-modules";
import { validZone } from "./date-values";
import type { Field, Identity, Page, Space as BareSpace, View } from "./types";

type Space = BareSpace & { encrypted?: number };
// lib/api.ts lazily (it imports this module).
const api = () => import("./api");

const uuid = z.uuid();
const TITLE_MAX = 1000;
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

const refusedTarget = () => new HttpError(400, "Dorthin lässt sich die Aufgabe nicht verschieben.");
const encryptedRefused = () =>
  new HttpError(409, "Aufgaben in verschlüsselten Bereichen lassen sich nicht verschieben – der Server kann ihren Inhalt nicht lesen.");
const changed = () => new HttpError(409, "Die Aufgabe wurde inzwischen geändert. Bitte neu laden.");

type Database = { fields: Field[]; settings: Record<string, unknown> | undefined; views: View[] };
async function databaseOf(pageId: string): Promise<Database> {
  const raw = await one<{ fields: string; settings: string | null; views: string | null }>("SELECT fields,settings,views FROM databases WHERE page_id=?", pageId);
  if (!raw) throw new HttpError(404, "Datenbank nicht gefunden.");
  let views: View[] = [];
  try {
    const parsed = raw.views ? JSON.parse(raw.views) : [];
    if (Array.isArray(parsed)) views = parsed;
  } catch {}
  return { fields: JSON.parse(raw.fields) as Field[], settings: raw.settings ? JSON.parse(raw.settings) : undefined, views };
}
// A database counts for My tasks: it knows "done" (a status or checkbox).
const holdsTasks = (db: Database) => !!doneRule(db.fields, db.settings as never);

// The destination, checked: a document or a task database the person may
// write to, unlocked, not encrypted, in the source's workspace.
async function checkTarget(user: Identity, targetId: string, workspaceId: string, day?: { today?: string; zone?: string }): Promise<Page> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", targetId);
  if (page?.kind === "journal" && day) return await checkTarget(user, await journalToday(user, page, workspaceId, day), workspaceId);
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

// Today's day of a journal as a destination (#1037): the journal checked
// as "Journal · heute" checks it (journalTargetProblem: writable, not
// locked, no PIN pending, not encrypted) and switched on, then the day made
// the way opening the journal makes it – also when today's day is in the
// trash (a fresh one, as addToJournal). Returns the day's id.
async function journalToday(user: Identity, journal: Page, workspaceId: string, day: { today?: string; zone?: string }): Promise<string> {
  const problem = await journalTargetProblem(user, journal, workspaceId);
  if (problem === "encrypted") throw encryptedRefused();
  if (problem === "locked") throw new HttpError(409, "Dieses Ziel ist gesperrt.");
  if (problem || (await moduleOffIn("journal", workspaceId))) throw refusedTarget();
  const zone = day.zone && validZone(day.zone) ? day.zone : undefined;
  const today = todayIn(zone, day.today);
  const { command } = await api();
  type Rolled = { dayId: string; trashed?: boolean };
  const roll = (recreate: boolean) =>
    command(user, { action: "journal.roll", pageId: journal.id, date: today, write: true, recreate, ...(zone ? { zone } : {}) }, true) as Promise<Rolled>;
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
  const { taskTargetJournals } = await import("./my-task-target");
  const open = new Set(spaces.map((s) => s.id));
  const journals = [];
  for (const j of await taskTargetJournals(user, workspaceId)) {
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", j.id);
    if (page && open.has(page.space_id)) journals.push({ ...j, page });
  }
  const out: MoveTarget[] = [];
  for (const j of journals) {
    const title = j.title || ct("Journal", "Journal");
    const label = journals.length > 1 ? ct(`Heute (${title})`, `Today (${title})`) : ct("Heute (Journal)", "Today (journal)");
    const day = exclude ? await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL", j.id, today) : undefined;
    out.push({ value: `journal:${j.id}`, label, path: [j.space, title].filter(Boolean), level: 0, kind: "journal", ...(day && day.id === exclude ? { disabled: true } : {}) });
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
    const owner = (count.get(s.name) || 0) > 1 && s.owner_id !== user.id ? await one<{ name: string }>("SELECT name FROM users WHERE id=?", s.owner_id) : undefined;
    out.push(owner?.name ? { ...s, name: `${s.name} (${owner.name})` } : s);
  }
  return out;
}

// The picker's destinations (task.moveTargets): the tree of what the
// person sees (lib/move-targets.ts) without encrypted spaces; only
// documents and task databases the person may write to can be chosen, the
// rest is shown for orientation. `exclude`: the task's own page (nothing to move there).
export async function taskMoveTargets(user: Identity, workspaceId: string, exclude: string | null, day: { today?: string; zone?: string } = {}): Promise<MoveTarget[]> {
  const { requireMember } = await import("./permissions");
  await requireMember(user, workspaceId);
  // #1037: only what the person can see – the spaces of their sidebar
  // (lib/space-order.ts visibleSpaces) and the pages they may open. Before,
  // every space and page of the workspace was listed (greyed out), other
  // members' private spaces and their pages ("Aufgaben") among them.
  const { visibleSpaces } = await import("./space-order");
  const { pageRole } = await import("./permissions");
  const visible = (await visibleSpaces(user, workspaceId)) as Space[];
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
  const { source, targetId, today, zone } = taskMoveInput.parse(raw);
  const day = { today, zone };
  const { command } = await api();
  if (source.kind === "task") {
    const rowId = source.rowId || null;
    const page = await writableTaskDocument(user, source.pageId, rowId);
    if (await isEncryptedPage(page)) throw encryptedRefused();
    const target = await checkTarget(user, targetId, page.workspace_id, day);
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
  const target = await checkTarget(user, targetId, db.workspace_id, day);
  if (target.kind !== "document") throw refusedTarget();
  const { fields, settings, views } = await databaseOf(db.id);
  const hidden = await hiddenFieldsFor(user, db, fields);
  const shown = (f: Field | undefined) => (f && !hidden.has(f.id) ? f : undefined);
  const cells = (typeof row.cells === "string" ? JSON.parse(row.cells) : row.cells) as Record<string, unknown>;
  // Everybody with the document reads the task.
  const title = shown(fields[0]) ? (await titleForReaders({ pageId: target.id }, fields, cells)).replace(/\s+/g, " ").trim() : "";
  // The date My tasks shows (a range's end, or its start while the end is empty, #1295).
  const dueProp = recordDueField(shownDue(dueDates(fields, settings as never, views), (f) => !!shown(f)), cells);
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
