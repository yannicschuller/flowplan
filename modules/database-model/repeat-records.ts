// Repeating records ("wiederkehrende Aufgabe"): a record with a repeat rule
// (modules/shared/recurrence.ts) gets a successor once it is done – a copy that is
// open again, with the rule's date property moved to the next occurrence
// and the other dates moved by as many days. The rule moves on to the
// successor, so marking the old record done again creates nothing.
import { AsyncLocalStorage } from "node:async_hooks";
import { isCellText } from "./empty-value";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { id, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { dateRemindersTable } from "@/modules/platform/db-schema/date-reminders";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowGrantsTable } from "@/modules/platform/db-schema/row-grants";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { localDay, nextOccurrence, parseRepeat, repeatSchema, shiftDateValue } from "@/modules/shared/recurrence";
import { Temporal, validDateValue } from "@/modules/shared/date-values";
import { moveRecordReminders } from "@/modules/notifications/page-reminder-shift";
import { doneRule, isDone, type DatabaseSettings } from "./database-settings-schema";
import type { Field, Identity, Row } from "@/modules/shared/types";

type Cells = Row["cells"];
// Values the server computes; a successor gets its own.
const COMPUTED = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "last_contact", "next_step"]);

const repeatInput = z.object({
  pageId: z.string().uuid(),
  rowId: z.string().uuid(),
  version: z.number().int().positive(),
  repeat: repeatSchema.nullable(),
});
// Command "row.repeat": sets or removes the rule of a record.
export async function setRowRepeat(user: Identity, input: Parameters<typeof repeatInput.parse>[0]) {
  const b = repeatInput.parse(input);
  const { row } = await requireRow(user, b.pageId, b.rowId, true);
  if (row.version !== b.version) throw new HttpError(409, "Der Eintrag wurde inzwischen geändert. Bitte erneut versuchen.");
  let stored = "";
  if (b.repeat) {
    const fields: Field[] = JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, b.pageId)).limit(1))[0]!.fields);
    if (fields.find((f) => f.id === b.repeat!.field)?.type !== "date")
      throw new HttpError(400, "Die Wiederholung braucht eine Datumseigenschaft.");
    const rule = { ...b.repeat };
    // Monthly and yearly rules keep the day of the month they start on.
    const raw: string | Cells = row.cells;
    const cells: Cells = isCellText(raw) ? JSON.parse(raw) : raw;
    const value = cells[rule.field];
    if (rule.freq !== "daily" && rule.freq !== "weekly" && !rule.day && validDateValue(value))
      rule.day = Temporal.PlainDate.from(localDay(value, rule.timeZone)).day;
    if (rule.freq !== "weekly") delete rule.weekdays;
    stored = JSON.stringify(rule);
  }
  await orm
    .update(rowsTable)
    .set({ repeat: stored, version: sql`${rowsTable.version} + 1`, updated_by: user.id, updated_at: nowText() })
    .where(eq(rowsTable.id, row.id));
  return { ok: true };
}

// The reminders of a record's dates (modules/databases/date-reminders.ts) moved to its
// successor: armed from now, for the successor's dates.
export async function moveDateReminders(pageId: string, fromRowId: string, toRowId: string, cells: Cells) {
  const t = dateRemindersTable;
  const reminders = await orm.select({ user_id: t.user_id, field_id: t.field_id }).from(t).where(and(eq(t.row_id, fromRowId), eq(t.page_id, pageId)));
  for (const r of reminders) {
    const value = cells[r.field_id];
    await orm
      .update(t)
      .set({ row_id: toRowId, observed_value: validDateValue(value) ? value : null, armed_at: Date.now(), fired_value: null })
      .where(and(eq(t.user_id, r.user_id), eq(t.row_id, fromRowId), eq(t.field_id, r.field_id)));
  }
}

// Capture just this completion, not records created by its rules or other requests.
type Completion = { rowId: string; next?: { id: string; days: number } };
const completion = new AsyncLocalStorage<Completion>();
export async function trackCompletion<Result>(rowId: string, update: () => Promise<Result>) {
  const change: Completion = { rowId };
  await completion.run(change, update);
  return change.next;
}

// After a change: when a repeating record became done, creates its successor
// and returns its id (the caller runs the "created" automations).
export async function spawnNextRecord(
  actor: Identity | null,
  pageId: string,
  rowId: string,
  fields: Field[],
  settings: DatabaseSettings,
  before: Cells,
  after: Cells,
): Promise<string | null> {
  const done = doneRule(fields, settings);
  if (!done || isDone(done, before) || !isDone(done, after)) return null;
  const [row] = await orm
    .select({ repeat: rowsTable.repeat, created_by: sql<Row["created_by"]>`${rowsTable.created_by}`, icon: rowsTable.icon, cover: rowsTable.cover, access: rowsTable.access })
    .from(rowsTable)
    .where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, pageId)))
    .limit(1);
  const rule = parseRepeat(row?.repeat);
  if (!row || !rule) return null;
  // Rules set before the zone was kept count in UTC, as they did.
  const zone = rule.timeZone || "UTC";
  const today = Temporal.Now.plainDateISO(zone).toString();
  const current = after[rule.field];
  const base = validDateValue(current) ? localDay(current, zone) : today;
  const next = nextOccurrence(base, rule);
  const days = Temporal.PlainDate.from(base).until(Temporal.PlainDate.from(next), { largestUnit: "days" }).days;
  const cells: Cells = {};
  for (const [key, value] of Object.entries(after)) {
    const field = fields.find((f) => f.id === key);
    if (field && COMPUTED.has(field.type)) continue;
    cells[key] = field?.type === "date" && validDateValue(value) ? shiftDateValue(value, days, zone) : value;
  }
  cells[rule.field] = validDateValue(current) ? shiftDateValue(current, days, zone) : next;
  // Open again: the status it had before, or an unticked box.
  cells[done.field.id] = done.field.type === "checkbox" ? false : before[done.field.id] ?? "";
  const rid = id(),
    author = actor?.id || row.created_by;
  await orm.insert(rowsTable).values({
    id: rid,
    page_id: pageId,
    cells: JSON.stringify(cells),
    position: Date.now(),
    // The successor keeps the original's creator (its manager) and record
    // grants; whoever completed it is only the last editor (#487).
    created_by: row.created_by ?? null,
    updated_by: author,
    icon: row.icon,
    cover: row.cover,
    access: row.access,
    repeat: row.repeat,
  });
  const g = rowGrantsTable;
  await orm
    .insert(g)
    .select(orm.select({ row_id: sql<string>`${rid}`.as("row_id"), user_id: g.user_id, group_id: g.group_id, role: g.role }).from(g).where(eq(g.row_id, rowId)));
  await orm.update(rowsTable).set({ repeat: "" }).where(eq(rowsTable.id, rowId));
  // The reminders go with the rule (#1025): the done record's would not go
  // out any more; the successor's remind of its own dates.
  await moveDateReminders(pageId, rowId, rid, cells);
  await moveRecordReminders(pageId, rowId, rid, days);
  const [doc] = await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, rowId)).limit(1);
  const html = doc?.html;
  if (html) await replaceRowDocument(rid, html, author);
  const change = completion.getStore();
  if (change?.rowId === rowId) change.next = { id: rid, days };
  return rid;
}
