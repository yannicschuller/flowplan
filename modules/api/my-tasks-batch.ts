// Several tasks at once in My tasks (#971): the bar of a selection –
// "Fälligkeit …", "Erledigt", "Zuweisen …" (#1089), "In Seite verschieben
// …", "Löschen" – and
// dragging selected rows or cards to another due group. One command
// (tasks.batch) for the whole selection instead of one request per task;
// each item still goes through the command that changes one task, with its
// own checks (task.update, task.delete, task.move, row.update, row.delete),
// inside the one transaction. Items the person may not change (read-only,
// locked, behind a PIN, changed meanwhile) are skipped and counted; the
// rest is done.
//
// Tasks of one document are changed from the last to the first: taking one
// out (or a recurring task's next occurrence put in after it) never moves
// the position of those still to come. The answer's `undo` lists what puts
// each change back, in the order to run it (the reverse); tasks.batch.undo
// runs it – one "Rückgängig" for the whole batch.
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { parseZone } from "@/modules/shared/person-day";
import { orm } from "@/modules/platform/orm";
import { openSecret, sealSecret, signValue } from "@/modules/platform/secret-box";
import { moveDateReminders, trackCompletion } from "@/modules/database-model/repeat-records";
import { documentFingerprint } from "@/modules/databases/database-operations";
import { moveRecordReminders, shiftTaskReminders } from "@/modules/notifications/page-reminder-shift";
import { parseRepeat } from "@/modules/shared/recurrence";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { requireRow } from "@/modules/record-access/require-row";
import { doneRule, dueDates, recordDueField, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { isClosedStatus, TASK_STATUSES } from "@/modules/document-model/task-status";
import { dueCells, rangeOther } from "@/modules/tasks/due-move";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { TASK_TEXT_MAX } from "@/modules/tasks/task-text-max";
import { ISO_DAY } from "@/modules/shared/due-range";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Field, Identity, Row, View } from "@/modules/shared/types";
import { mayHear } from "@/modules/document-model/comment-recipients";
import { ASSIGN_MAX, recordAssignment } from "@/modules/tasks/my-task-assign";
import { nodeAtPath, taskItemPath, type RemovedTask } from "@/modules/tasks/doc-task-remove";
import { extractTasks, NOT_READABLE_MESSAGE, writableTaskDocument } from "@/modules/tasks/doc-tasks";
import { rewriteDocument } from "@/modules/document-model/document-rewrite";
import { nextRepeatTask } from "@/modules/document-model/task-repeat-node";
import { localToday } from "@/modules/document-model/task-due";
import { isMultiPerson, ONE_PERSON_MESSAGE, personCell, personIds } from "@/modules/database-model/person-values";

const uuid = z.uuid();
const day = z.string().regex(ISO_DAY);
const dateValue = z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/);
export const BATCH_MAX = 200;

const item = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("task"),
    pageId: uuid,
    rowId: uuid.nullable().optional(),
    index: z.number().int().min(0).max(5000),
    text: z.string().max(TASK_TEXT_MAX),
    // For `due`: this item's own date (dragging keeps each item's rule).
    due: day.nullable().optional(),
  }),
  // A record's own date may have a time of day (#1031, the postpone
  // options): a wall time or an instant, as its date property takes it.
  z.object({ kind: z.literal("record"), pageId: uuid, rowId: uuid, due: dateValue.nullable().optional() }),
]);
export const tasksBatchInput = z.object({
  items: z.array(item).min(1).max(BATCH_MAX),
  op: z.discriminatedUnion("kind", [
    // The new due date (null: none); an item's own `due` wins.
    z.object({ kind: z.literal("due"), due: day.nullable().optional(), zone: z.string().max(100).optional() }),
    z.object({ kind: z.literal("done"), today: day.optional() }),
    z.object({ kind: z.literal("delete") }),
    // A journal as `targetId`: its today's day (#1037) – `today`/`zone` say which.
    z.object({ kind: z.literal("move"), targetId: uuid, today: day.optional(), zone: z.string().max(100).optional() }),
    // #1089: given to these people instead of whoever has it (none: nobody).
    z.object({ kind: z.literal("assign"), people: z.array(uuid).max(ASSIGN_MAX) }),
  ]),
});
type Item = z.infer<typeof item>;

const taskStatus = z.enum(TASK_STATUSES);
const childState = z.object({ index: z.number().int().min(0).max(5000), text: z.string().max(TASK_TEXT_MAX), status: taskStatus });
const deletedTask = z.object({ removed: z.record(z.string(), z.unknown()) });
const moveUndo = z.object({ from: z.record(z.string(), z.unknown()), to: z.record(z.string(), z.unknown()) });
const movedTask = z.object({ undo: moveUndo });

// One step back; run in the order of the list.
const undoStep = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("task.update"), pageId: uuid, rowId: uuid.nullable().optional(), index: z.number().int().min(0).max(5000), text: z.string().max(TASK_TEXT_MAX), due: day.nullable().optional(), status: taskStatus.optional(), repeat: z.string().max(60).nullable().optional(), assignees: z.array(uuid).max(ASSIGN_MAX).optional(), children: z.array(childState).max(5000).optional() }),
  z.object({ kind: z.literal("task.delete"), pageId: uuid, rowId: uuid.nullable().optional(), index: z.number().int().min(0).max(5000), text: z.string().max(TASK_TEXT_MAX), occurrence: z.string().optional(), days: z.number().int().default(0) }),
  deletedTask.extend({ kind: z.literal("task.restore"), pageId: uuid, rowId: uuid.nullable().optional() }),
  moveUndo.extend({ kind: z.literal("task.move.undo") }),
  z.object({ kind: z.literal("row.cells"), pageId: uuid, rowId: uuid, cells: z.record(z.string(), z.unknown()), successor: z.string().max(1024).optional() }),
  z.object({ kind: z.literal("row.restore"), rowId: uuid }),
]);
export type BatchUndoStep = z.infer<typeof undoStep>;
export const tasksBatchUndoInput = z.object({ undo: z.array(undoStep).max(BATCH_MAX * 2) });

// What makes an item skipped rather than failing the batch.
const skippable = (e: HttpError) => [400, 403, 404, 409, 423].includes(e.status);

async function recordFields(pageId: string): Promise<{ fields: Field[]; settings: DatabaseSettings | undefined; views: View[] }> {
  const [raw] = await orm.select({ fields: databasesTable.fields, settings: databasesTable.settings, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  if (!raw) throw new HttpError(404, "Datenbank nicht gefunden.");
  let views: View[] = [];
  try {
    const parsed = raw.views ? JSON.parse(raw.views) : [];
    if (Array.isArray(parsed)) views = parsed;
  } catch {}
  return { fields: JSON.parse(raw.fields), settings: raw.settings ? JSON.parse(raw.settings) : undefined, views };
}
async function stored(task: Extract<Item, { kind: "task" }>) {
  const t = docTasksTable;
  const [row] = await orm
    .select({ status: t.status, checked: t.checked, due: t.due, repeat: t.repeat })
    .from(t)
    .where(and(eq(t.page_id, task.pageId), eq(t.row_id, task.rowId || ""), eq(t.idx, task.index)))
    .limit(1);
  return row;
}

export async function runTasksBatch(user: Identity, raw: Parameters<CommandRunner>[1], command: CommandRunner) {
  const { items, op } = tasksBatchInput.parse(raw);
  // Records first (they shift nothing), then the tasks of each document from the last to the first.
  const ordered = [...items].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "record" ? -1 : 1;
    if (a.kind === "task" && b.kind === "task") {
      const doc = `${a.pageId}:${a.rowId || ""}`.localeCompare(`${b.pageId}:${b.rowId || ""}`);
      // A move keeps their order in the destination: first to last, each
      // position corrected by the task items taken out before it.
      return doc || (op.kind === "move" ? a.index - b.index : b.index - a.index);
    }
    return 0;
  });
  const undo: BatchUndoStep[] = [];
  let done = 0,
    skipped = 0;
  // Why the first item was skipped (shown when nothing was done, #1089).
  let reason = "";
  // Moves: the task items taken out of each document so far.
  const takenOut = new Map<string, number>();
  for (const original of ordered) {
    const doc = original.kind === "task" ? `${original.pageId}:${original.rowId || ""}` : "";
    const entry = original.kind === "task" && takenOut.has(doc) ? { ...original, index: original.index - takenOut.get(doc)! } : original;
    try {
      const steps = entry.kind === "task" ? await taskStep(user, entry, op, command) : await recordStep(user, entry, op, command);
      if (steps === null) continue;
      undo.unshift(...steps);
      done++;
      const removed = steps[0]?.kind === "task.move.undo" ? steps[0].from.removed : undefined;
      if (entry.kind === "task" && z.util.isObject(removed) && z.util.isObject(removed.node))
        takenOut.set(doc, (takenOut.get(doc) || 0) + countTaskItems(removed.node));
    } catch (e) {
      if (!(e instanceof HttpError) || !skippable(e)) throw e;
      skipped++;
      reason ||= e.message;
    }
  }
  return { done, skipped, undo, ...(!!reason && { reason }) };
}

// The task items in a removed node (the item, its subtasks).
function countTaskItems(node: RemovedTask["node"]): number {
  let count = node.type === "taskItem" ? 1 : 0;
  if (Array.isArray(node.content)) {
    for (const child of node.content) if (z.util.isObject(child)) count += countTaskItems(child);
  }
  return count;
}

type Op = z.infer<typeof tasksBatchInput>["op"];

async function taskStep(user: Identity, task: Extract<Item, { kind: "task" }>, op: Op, command: CommandRunner): Promise<BatchUndoStep[] | null> {
  const where = { pageId: task.pageId, rowId: task.rowId || null, index: task.index, text: task.text };
  if (op.kind === "assign") {
    // Who has it now: its attribute and the mentions in its line.
    const t = docTasksTable;
    const holders = () =>
      orm.select({ assignee: t.assignee, text: t.text }).from(t)
        .where(and(eq(t.page_id, task.pageId), eq(t.row_id, task.rowId || ""), eq(t.idx, task.index)));
    const before = (await holders()).map((t) => t.assignee).filter((x): x is string => !!x);
    const wanted = personIds(op.people.map((x) => x.toLowerCase()));
    if (before.length === wanted.length && wanted.every((x) => before.includes(x))) return null;
    await command(user, { action: "task.update", ...where, assignees: wanted }, true);
    // A mention taken out of its line changes its text: undo finds it by the new one.
    const text = (await holders())[0]?.text ?? task.text;
    return [{ kind: "task.update", ...where, text, assignees: before }];
  }
  if (op.kind === "due") {
    const due = task.due !== undefined ? task.due : (op.due ?? null);
    const before = await stored(task);
    await command(user, { action: "task.update", ...where, due }, true);
    return [{ kind: "task.update", ...where, due: before?.due ?? null }];
  }
  if (op.kind === "done") {
    const before = await stored(task);
    const status = taskStatus.parse(before?.status ?? (before && Number(before.checked) ? "done" : "open"));
    if (isClosedStatus(status)) return null;
    await writableTaskDocument(user, where.pageId, where.rowId);
    const children: z.infer<typeof childState>[] = [];
    let following: BatchUndoStep | undefined;
    await rewriteDocument(where.pageId, where.rowId, user.id, (doc) => {
      const path = taskItemPath(doc, task.index);
      const parent = path && nodeAtPath(doc, path);
      if (parent) {
        for (const child of extractTasks(parent.toJSON()).slice(1))
          children.push({ index: task.index + child.index, text: child.text.slice(0, TASK_TEXT_MAX), status: child.status });
        const next = before?.repeat && nextRepeatTask(parent, op.today || localToday());
        if (next) {
          const index = task.index + children.length + 1;
          const days = before.due ? (Date.parse(next.attrs.due) - Date.parse(before.due)) / 86400000 : 0;
          const occurrence = signValue("task-occurrence", JSON.stringify([user.id, where.pageId, where.rowId, index, days, next]));
          following = { kind: "task.delete", ...where, index, occurrence, days };
        }
      }
      return null;
    });
    await command(user, { action: "task.update", ...where, checked: true, ...(!!op.today && { today: op.today }) }, true);
    const changed = children.filter((child) => !isClosedStatus(child.status));
    const back: BatchUndoStep = { kind: "task.update", ...where, status, ...(!!before?.repeat && { repeat: before.repeat }), ...(changed.length && { children: changed }) };
    // A recurring task put its next occurrence right after it: that goes first.
    return following ? [following, back] : [back];
  }
  if (op.kind === "delete") {
    const { removed } = deletedTask.parse(await command(user, { action: "task.delete", ...where }, true));
    return [{ kind: "task.restore", pageId: task.pageId, rowId: task.rowId || null, removed }];
  }
  const moved = movedTask.parse(
    await command(user, { action: "task.move", source: { kind: "task", ...where }, targetId: op.targetId, today: op.today, zone: op.zone }, true),
  );
  return [{ kind: "task.move.undo", ...moved.undo }];
}

async function recordStep(user: Identity, record: Extract<Item, { kind: "record" }>, op: Op, command: CommandRunner): Promise<BatchUndoStep[] | null> {
  const { page, row } = await requireRow(user, record.pageId, record.rowId, true);
  const encoded = z.string().safeParse(row.cells);
  const cells: Row["cells"] = encoded.success ? JSON.parse(encoded.data) : row.cells;
  const version = Number(row.version);
  if (op.kind === "assign") {
    const { fields } = await recordFields(page.id);
    const { field, writable } = await recordAssignment(user, page, fields);
    if (!field || !writable) throw new HttpError(400, ct("Diese Datenbank hat keine Person, die du hier setzen kannst.", "This database has no person property you can set here."));
    const before = personIds(cells[field.id]);
    const wanted = personIds(op.people.map((x) => x.toLowerCase()));
    if (wanted.length > 1 && !isMultiPerson(field)) throw new HttpError(400, ONE_PERSON_MESSAGE);
    if (before.length === wanted.length && wanted.every((x) => before.includes(x))) return null;
    // Each new person a member who may read the record.
    for (const uid of wanted.filter((x) => !before.includes(x))) {
      const [member] = await orm
        .select({ name: usersTable.name })
        .from(usersTable)
        .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
        .where(and(eq(usersTable.id, uid), eq(membersTable.workspace_id, page.workspace_id)))
        .limit(1);
      if (!member) throw new HttpError(400, "Die Person ist kein Mitglied dieses Arbeitsbereichs.");
      if (!(await mayHear(uid, page, row.id))) throw new HttpError(400, NOT_READABLE_MESSAGE(member.name));
    }
    await command(user, { action: "row.update", pageId: page.id, rowId: row.id, version, cells: { [field.id]: personCell(field, wanted) } }, true);
    return [{ kind: "row.cells", pageId: page.id, rowId: row.id, cells: { [field.id]: cells[field.id] ?? personCell(field, []) } }];
  }
  if (op.kind === "due") {
    // The property My tasks shows the date from (a range's end, or its
    // start while the end is empty, #1295).
    const { fields, settings, views } = await recordFields(page.id);
    const dates = dueDates(fields, settings, views);
    const field = recordDueField(dates, cells);
    if (!field) throw new HttpError(400, ct("Eigenschaft fehlt.", "Property missing."));
    const due = record.due !== undefined ? record.due : (op.due ?? null);
    // The range's other end comes along (#1776), if the person may write it.
    const range = rangeOther(views, field, fields, dates?.start);
    const other = range && !(await unwritableFieldIds(user, page, fields)).has(range.id) ? { field: range.id, value: cells[range.id] } : null;
    const next = dueCells(field.id, cells[field.id], due, other, parseZone(op.zone));
    await command(user, { action: "row.update", pageId: page.id, rowId: row.id, version, cells: next }, true);
    return [{ kind: "row.cells", pageId: page.id, rowId: row.id, cells: Object.fromEntries(Object.keys(next).map((id) => [id, cells[id] ?? ""])) }];
  }
  if (op.kind === "done") {
    const { fields, settings } = await recordFields(page.id);
    const rule = doneRule(fields, settings);
    if (!rule) throw new HttpError(400, ct("Diese Datenbank kennt kein „Erledigt“.", "This database has no “done” state."));
    const value = rule.field.type === "checkbox" ? true : rule.values[0];
    if (cells[rule.field.id] === value || (rule.field.type !== "checkbox" && rule.values.includes(String(cells[rule.field.id] ?? "")))) return null;
    const next = await trackCompletion(row.id, () =>
      command(user, { action: "row.update", pageId: page.id, rowId: row.id, version, cells: { [rule.field.id]: value } }, true),
    );
    const back: BatchUndoStep = { kind: "row.cells", pageId: page.id, rowId: row.id, cells: { [rule.field.id]: cells[rule.field.id] ?? (rule.field.type === "checkbox" ? false : "") } };
    if (next) {
      // Inline rules can update either row before the completion returns.
      const rows = await orm.select({ id: rowsTable.id, version: rowsTable.version })
        .from(rowsTable).where(and(eq(rowsTable.page_id, page.id), inArray(rowsTable.id, [row.id, next.id])));
      const current = rows.find((r) => r.id === row.id);
      const successor = rows.find((r) => r.id === next.id);
      if (current && successor) {
        const snapshot = { ...next, version: current.version, nextVersion: successor.version, document: await documentFingerprint(next) };
        back.successor = sealSecret(JSON.stringify(snapshot), `task-undo:${user.id}:${page.id}:${row.id}`);
      }
    }
    return [back];
  }
  if (op.kind === "delete") {
    await command(user, { action: "row.delete", pageId: page.id, rowId: row.id }, true);
    return [{ kind: "row.restore", rowId: row.id }];
  }
  const moved = movedTask.parse(
    await command(user, { action: "task.move", source: { kind: "record", pageId: page.id, rowId: row.id }, targetId: op.targetId, today: op.today, zone: op.zone }, true),
  );
  return [{ kind: "task.move.undo", ...moved.undo }];
}

const completion = z.object({ id: uuid, days: z.number().int(), version: z.number().int(), nextVersion: z.number().int(), document: z.string() });

async function undoRepeat(user: Identity, pageId: string, row: Row, token: string, command: CommandRunner) {
  const conflict = new HttpError(409, "Der Eintrag wurde inzwischen geändert. Bitte erneut versuchen.");
  let next: z.infer<typeof completion>;
  try {
    next = completion.parse(JSON.parse(openSecret(token, `task-undo:${user.id}:${pageId}:${row.id}`)));
  } catch {
    throw conflict;
  }
  if (row.version !== next.version || row.repeat) throw conflict;
  const { row: successor } = await requireRow(user, pageId, next.id, true);
  const repeat = parseRepeat(successor.repeat);
  if (!repeat || successor.version !== next.nextVersion) throw conflict;
  const raw = z.string().safeParse(row.cells);
  await moveDateReminders(pageId, next.id, row.id, raw.success ? JSON.parse(raw.data) : row.cells);
  await moveRecordReminders(pageId, next.id, row.id, -next.days);
  await command(user, { action: "rows.bulk", pageId, operation: "delete", rows: [{ id: next.id, version: next.nextVersion, document: next.document }] }, true);
  await command(user, { action: "row.repeat", pageId, rowId: row.id, version: row.version, repeat }, true);
}

// "Rückgängig" for a whole batch: every step, in order.
export async function undoTasksBatch(user: Identity, raw: Parameters<CommandRunner>[1], command: CommandRunner) {
  const { undo } = tasksBatchUndoInput.parse(raw);
  for (const step of undo) {
    if (step.kind === "task.update") {
      const { kind: _kind, children, ...rest } = step;
      await command(user, { action: "task.update", ...rest }, true);
      for (const child of children ?? [])
        await command(user, { action: "task.update", pageId: step.pageId, rowId: step.rowId, ...child }, true);
    } else if (step.kind === "task.delete") {
      const { kind: _kind, occurrence, days, ...rest } = step;
      if (occurrence) {
        const rowId = step.rowId ?? null;
        await writableTaskDocument(user, step.pageId, rowId);
        await rewriteDocument(step.pageId, rowId, user.id, (doc) => {
          const path = taskItemPath(doc, step.index);
          const next = path && nodeAtPath(doc, path);
          if (!next || occurrence !== signValue("task-occurrence", JSON.stringify([user.id, step.pageId, rowId, step.index, days, next])))
            throw new HttpError(409, "Die Aufgabe wurde inzwischen geändert. Bitte neu laden.");
          return null;
        });
        await command(user, { action: "task.delete", ...rest }, true);
        if (days) await shiftTaskReminders(step.pageId, rowId, step.text, -days);
        continue;
      }
      try {
        await command(user, { action: "task.delete", ...rest }, true);
      } catch (e) {
        // The next occurrence was changed or removed meanwhile: it stays.
        if (!(e instanceof HttpError) || !skippable(e)) throw e;
      }
    } else if (step.kind === "task.restore") await command(user, { action: "task.restore", pageId: step.pageId, rowId: step.rowId, removed: step.removed }, true);
    else if (step.kind === "task.move.undo") await command(user, { action: "task.move.undo", from: step.from, to: step.to }, true);
    else if (step.kind === "row.cells") {
      const { row } = await requireRow(user, step.pageId, step.rowId, true);
      if (step.successor) await undoRepeat(user, step.pageId, row, step.successor, command);
      await command(user, { action: "row.update", pageId: step.pageId, rowId: step.rowId, version: Number(row.version) + (step.successor ? 1 : 0), cells: step.cells }, true);
    } else await command(user, { action: "row.trash.restore", trashId: step.rowId }, true);
  }
  return { ok: true };
}
