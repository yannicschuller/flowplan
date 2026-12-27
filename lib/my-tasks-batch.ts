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
import { all, one } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { requireRow } from "./row-documents";
import { doneRule, dueDates, isDone, recordDueField } from "./database-settings-schema";
import { dueCells, rangeOther } from "./due-move";
import { unwritableFieldIds } from "./field-access";
import { parseZone } from "./person-day";
import { isClosedStatus, TASK_STATUSES, type TaskStatus } from "./task-status";
import { TASK_TEXT_MAX } from "./task-text-max";
import type { Field, Identity, View } from "./types";
import { mayHear } from "./comment-recipients";
import { ASSIGN_MAX, recordAssignment } from "./my-task-assign";
import { NOT_READABLE_MESSAGE, undoDocTaskCompletion } from "./doc-tasks";
import { CompletionKept, undoRecordCompletion } from "./completion-undo";
import { recordPageEdit } from "./page-activity";
import { isMultiPerson, ONE_PERSON_MESSAGE, personCell, personIds } from "./person-values";

// lib/api.ts lazily (it imports this module).
const api = () => import("./api");
const uuid = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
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
    // `zone`: the person's, so that a range keeps its times of day.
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

// One step back; run in the order of the list.
const undoStep = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("task.update"), pageId: uuid, rowId: uuid.nullable().optional(), index: z.number().int().min(0).max(5000), text: z.string().max(TASK_TEXT_MAX), due: day.nullable().optional(), status: z.enum(TASK_STATUSES).optional(), repeat: z.string().max(60).nullable().optional(), assignees: z.array(uuid).max(ASSIGN_MAX).optional() }),
  z.object({ kind: z.literal("task.delete"), pageId: uuid, rowId: uuid.nullable().optional(), index: z.number().int().min(0).max(5000), text: z.string().max(TASK_TEXT_MAX) }),
  z.object({ kind: z.literal("task.restore"), pageId: uuid, rowId: uuid.nullable().optional(), removed: z.record(z.string(), z.unknown()) }),
  z.object({ kind: z.literal("task.move.undo"), from: z.record(z.string(), z.unknown()), to: z.record(z.string(), z.unknown()) }),
  z.object({ kind: z.literal("row.cells"), pageId: uuid, rowId: uuid, cells: z.record(z.string(), z.unknown()) }),
  z.object({ kind: z.literal("row.restore"), rowId: uuid }),
]);
export type BatchUndoStep = z.infer<typeof undoStep>;
export const tasksBatchUndoInput = z.object({ undo: z.array(undoStep).max(BATCH_MAX * 2) });

// What makes an item skipped rather than failing the batch.
const skippable = (e: unknown) => e instanceof HttpError && [400, 403, 404, 409, 423].includes(e.status);

async function recordFields(pageId: string) {
  const raw = (await one<{ fields: string; settings: string | null; views: string | null }>("SELECT fields,settings,views FROM databases WHERE page_id=?", pageId))!;
  let views: View[] = [];
  try {
    const parsed = raw.views ? JSON.parse(raw.views) : [];
    if (Array.isArray(parsed)) views = parsed;
  } catch {}
  return { fields: JSON.parse(raw.fields) as Field[], settings: raw.settings ? JSON.parse(raw.settings) : undefined, views };
}
async function stored(task: Extract<Item, { kind: "task" }>) {
  return await one<{ status: string | null; checked: number; due: string | null; repeat: string | null }>(
    "SELECT status,checked,due,repeat FROM doc_tasks WHERE page_id=? AND row_id=? AND idx=? LIMIT 1",
    task.pageId,
    task.rowId || "",
    task.index,
  );
}

export async function runTasksBatch(user: Identity, raw: unknown) {
  const { items, op } = tasksBatchInput.parse(raw);
  const { command } = await api();
  const run = (body: Record<string, unknown>) => command(user, body, true);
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
      const steps = entry.kind === "task" ? await taskStep(entry, op, run) : await recordStep(user, entry, op, run);
      if (steps === null) continue;
      undo.unshift(...steps);
      done++;
      const removed = steps[0]?.kind === "task.move.undo" ? (steps[0].from as { removed?: { node?: unknown } }).removed?.node : undefined;
      if (entry.kind === "task" && removed) takenOut.set(doc, (takenOut.get(doc) || 0) + countTaskItems(removed));
    } catch (e) {
      if (!skippable(e)) throw e;
      skipped++;
      reason ||= (e as HttpError).message;
    }
  }
  return { done, skipped, undo, ...(reason ? { reason } : {}) };
}

// The task items in a removed node (the item, its subtasks).
function countTaskItems(node: unknown): number {
  if (!node || typeof node !== "object") return 0;
  const n = node as { type?: string; content?: unknown[] };
  return (n.type === "taskItem" ? 1 : 0) + (Array.isArray(n.content) ? n.content.reduce<number>((sum, c) => sum + countTaskItems(c), 0) : 0);
}

type Op = z.infer<typeof tasksBatchInput>["op"];
type Run = (body: Record<string, unknown>) => Promise<unknown>;

async function taskStep(task: Extract<Item, { kind: "task" }>, op: Op, run: Run): Promise<BatchUndoStep[] | null> {
  const where = { pageId: task.pageId, rowId: task.rowId || null, index: task.index, text: task.text };
  if (op.kind === "assign") {
    // Who has it now: its attribute and the mentions in its line.
    const holders = async () =>
      (await all<{ assignee: string | null; text: string }>("SELECT assignee,text FROM doc_tasks WHERE page_id=? AND row_id=? AND idx=?", task.pageId, task.rowId || "", task.index));
    const before = (await holders()).map((t) => t.assignee).filter((x): x is string => !!x);
    const wanted = personIds(op.people.map((x) => x.toLowerCase()));
    if (before.length === wanted.length && wanted.every((x) => before.includes(x))) return null;
    await run({ action: "task.update", ...where, assignees: wanted });
    // A mention taken out of its line changes its text: undo finds it by the new one.
    const text = (await holders())[0]?.text ?? task.text;
    return [{ kind: "task.update", ...where, text, assignees: before }];
  }
  if (op.kind === "due") {
    const due = task.due !== undefined ? task.due : (op.due ?? null);
    const before = await stored(task);
    await run({ action: "task.update", ...where, due });
    return [{ kind: "task.update", ...where, due: before?.due ?? null }];
  }
  if (op.kind === "done") {
    const before = await stored(task);
    const status = (before?.status ?? (before && Number(before.checked) ? "done" : "open")) as TaskStatus;
    if (isClosedStatus(status)) return null;
    await run({ action: "task.update", ...where, checked: true, ...(op.today ? { today: op.today } : {}) });
    const back: BatchUndoStep = { kind: "task.update", ...where, status, ...(before?.repeat ? { repeat: before.repeat } : {}) };
    // A recurring task put its next occurrence right after it: that goes first.
    return before?.repeat ? [{ kind: "task.delete", ...where, index: task.index + 1 }, back] : [back];
  }
  if (op.kind === "delete") {
    const { removed } = (await run({ action: "task.delete", ...where })) as { removed: Record<string, unknown> };
    return [{ kind: "task.restore", pageId: task.pageId, rowId: task.rowId || null, removed }];
  }
  const moved = (await run({ action: "task.move", source: { kind: "task", ...where }, targetId: op.targetId, today: op.today, zone: op.zone })) as { undo: { from: Record<string, unknown>; to: Record<string, unknown> } };
  return [{ kind: "task.move.undo", ...moved.undo }];
}

async function recordStep(user: Identity, record: Extract<Item, { kind: "record" }>, op: Op, run: Run): Promise<BatchUndoStep[] | null> {
  const { page, row } = await requireRow(user, record.pageId, record.rowId, true);
  const cells = (typeof row.cells === "string" ? JSON.parse(row.cells) : row.cells) as Record<string, unknown>;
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
      const member = await one<{ name: string }>("SELECT u.name FROM users u JOIN members m ON m.user_id=u.id WHERE u.id=? AND m.workspace_id=?", uid, page.workspace_id);
      if (!member) throw new HttpError(400, "Die Person ist kein Mitglied dieses Arbeitsbereichs.");
      if (!(await mayHear(uid, page, row.id))) throw new HttpError(400, NOT_READABLE_MESSAGE(member.name));
    }
    await run({ action: "row.update", pageId: page.id, rowId: row.id, version, cells: { [field.id]: personCell(field, wanted) } });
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
    const next = dueCells(field.id, cells[field.id], due, other, parseZone(op.zone) ?? undefined);
    await run({ action: "row.update", pageId: page.id, rowId: row.id, version, cells: next });
    return [{ kind: "row.cells", pageId: page.id, rowId: row.id, cells: Object.fromEntries(Object.keys(next).map((id) => [id, cells[id] ?? ""])) }];
  }
  if (op.kind === "done") {
    const { fields, settings } = await recordFields(page.id);
    const rule = doneRule(fields, settings);
    if (!rule) throw new HttpError(400, ct("Diese Datenbank kennt kein „Erledigt“.", "This database has no “done” state."));
    const value = rule.field.type === "checkbox" ? true : rule.values[0];
    if (cells[rule.field.id] === value || (rule.field.type !== "checkbox" && rule.values.includes(String(cells[rule.field.id] ?? "")))) return null;
    await run({ action: "row.update", pageId: page.id, rowId: row.id, version, cells: { [rule.field.id]: value } });
    return [{ kind: "row.cells", pageId: page.id, rowId: row.id, cells: { [rule.field.id]: cells[rule.field.id] ?? (rule.field.type === "checkbox" ? false : "") } }];
  }
  if (op.kind === "delete") {
    await run({ action: "row.delete", pageId: page.id, rowId: row.id });
    return [{ kind: "row.restore", rowId: row.id }];
  }
  const moved = (await run({ action: "task.move", source: { kind: "record", pageId: page.id, rowId: row.id }, targetId: op.targetId, today: op.today, zone: op.zone })) as {
    undo: { from: Record<string, unknown>; to: Record<string, unknown> };
  };
  return [{ kind: "task.move.undo", ...moved.undo }];
}

// "Rückgängig" for a whole batch: every step, in order. A step that opens a
// task or record again takes back everything its completion did, as the
// server noted it (lib/completion-undo.ts) – the step only says which one.
// One whose next occurrence was worked on meanwhile stays completed; the
// others are still undone, and `reason` says why.
export async function undoTasksBatch(user: Identity, raw: unknown, afterCommit: (() => void)[]) {
  const { undo } = tasksBatchUndoInput.parse(raw);
  const { command } = await api();
  const run = (body: Record<string, unknown>) => command(user, body, true);
  let undone = 0;
  let kept: CompletionKept | null = null;
  let skipped = 0;
  const opens = (step?: BatchUndoStep): step is Extract<BatchUndoStep, { kind: "task.update" }> => step?.kind === "task.update" && !!step.status && !isClosedStatus(step.status);
  // Whether the completion's note put the task or record back (or refused).
  const reopened = async (takeBack: () => Promise<boolean>) => {
    try {
      return await takeBack();
    } catch (e) {
      if (!(e instanceof CompletionKept)) throw e;
      kept ??= e;
      skipped++;
      undone--;
      return true;
    }
  };
  const reopenTask = (step: Extract<BatchUndoStep, { kind: "task.update" }>) =>
    reopened(async () => {
      const publish = await undoDocTaskCompletion(user, step);
      if (!publish) return false;
      afterCommit.push(publish);
      await recordPageEdit(user, step.pageId);
      return true;
    });
  for (let i = 0; i < undo.length; i++) {
    const step = undo[i];
    const next = undo[i + 1];
    undone++;
    if (step.kind === "task.update") {
      if (opens(step) && (await reopenTask(step))) continue;
      const { kind: _kind, ...rest } = step;
      await run({ action: "task.update", ...rest });
    } else if (step.kind === "task.delete") {
      // The next occurrence of the recurring task the following step opens again.
      if (opens(next) && next.pageId === step.pageId && (next.rowId || null) === (step.rowId || null) && next.index === step.index - 1 && (await reopenTask(next))) {
        i++;
        continue;
      }
      undone--;
      const { kind: _kind, ...rest } = step;
      try {
        await run({ action: "task.delete", ...rest });
      } catch (e) {
        // The next occurrence was changed or removed meanwhile: it stays.
        if (!skippable(e)) throw e;
      }
    } else if (step.kind === "task.restore") await run({ action: "task.restore", pageId: step.pageId, rowId: step.rowId, removed: step.removed });
    else if (step.kind === "task.move.undo") await run({ action: "task.move.undo", from: step.from, to: step.to });
    else if (step.kind === "row.cells") {
      const { page } = await requireRow(user, step.pageId, step.rowId, true);
      const { fields, settings } = await recordFields(page.id);
      const rule = doneRule(fields, settings);
      if (rule && rule.field.id in step.cells && !isDone(rule, step.cells)) {
        const { [rule.field.id]: _state, ...others } = step.cells;
        if (await reopened(() => undoRecordCompletion(user, { pageId: page.id, rowId: step.rowId, field: rule.field.id }, run))) {
          if (!Object.keys(others).length) continue;
          step.cells = others;
        }
      }
      const { row } = await requireRow(user, page.id, step.rowId, true);
      await run({ action: "row.update", pageId: page.id, rowId: step.rowId, version: Number(row.version), cells: step.cells });
    } else await run({ action: "row.trash.restore", trashId: step.rowId });
  }
  if (kept && undone <= 0) throw kept;
  return { ok: true, ...(kept ? { skipped, reason: (kept as CompletionKept).message } : {}) };
}
