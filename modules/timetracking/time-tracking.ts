// Time tracking: a "time" property sums the time worked on a record. People
// start and stop a timer (one running timer per person – starting another
// stops the first) or add time by hand; the property holds the total in
// seconds, the entries keep who worked when (weekly report).
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { Temporal } from "@js-temporal/polyfill";
import { and, desc, eq, getTableColumns, gte, isNotNull, lte, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { validZone } from "@/modules/shared/date-values";
import { id, one, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { timeEntriesTable } from "@/modules/platform/db-schema/time-entries";
import { runningEntries } from "./timetracking-indexes";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, pageRole, requirePage } from "@/modules/workspaces/permissions";
import { mayHear } from "@/modules/document-model/comment-recipients";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { requireRow } from "@/modules/record-access/require-row";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { assertFieldsWritable, hiddenFieldsFor } from "@/modules/record-access/field-access";
import { entrySeconds } from "@/modules/shared/durations";
import { localDay, monday } from "./report-calendar";
import { cellText } from "@/modules/shared/cell-text";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { markLiveActivity } from "@/modules/notifications/live-activity-queue";

const fieldsOf = async (pageId: string): Promise<Field[]> => {
  const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  return JSON.parse(db?.fields || "[]");
};
// Where time added by hand goes (#1044): on the chosen day in the person's
// time zone (the server's when none is given), from 9:00 – earlier when it
// would run past midnight, so the whole duration stays on that day (and in
// that week).
export function manualEntryStart(date: string, minutes: number, zone?: string) {
  let day: Temporal.PlainDate;
  try {
    day = Temporal.PlainDate.from(date);
  } catch {
    return null;
  }
  const tz = zone && validZone(zone) ? zone : Temporal.Now.timeZoneId();
  const midnight = day.toZonedDateTime({ timeZone: tz }).epochMilliseconds;
  const nextMidnight = day.add({ days: 1 }).toZonedDateTime({ timeZone: tz }).epochMilliseconds;
  const nine = day.toZonedDateTime({ timeZone: tz, plainTime: "09:00" }).epochMilliseconds;
  return Math.max(midnight, Math.min(nine, nextMidnight - minutes * 60_000));
}

// The property's value: all finished entries of the record.
async function refreshTotal(pageId: string, rowId: string, fieldId: string) {
  const finished = await orm
    .select({ start: timeEntriesTable.start, end: timeEntriesTable.end })
    .from(timeEntriesTable)
    .where(and(eq(timeEntriesTable.row_id, rowId), eq(timeEntriesTable.field_id, fieldId), isNotNull(timeEntriesTable.end)));
  const total = finished.reduce((sum, e) => sum + entrySeconds(e.start, e.end), 0);
  const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, pageId))).limit(1);
  if (!row) return;
  const cells = JSON.parse(row.cells);
  cells[fieldId] = total;
  await orm
    .update(rowsTable)
    .set({ cells: JSON.stringify(cells), version: sql`${rowsTable.version} + 1`, updated_at: nowText() })
    .where(eq(rowsTable.id, rowId));
}

// Also for focus sessions of the mobile app, which end at a set time
// (modules/mobile/mobile-widgets.ts).
export async function stopRunning(userId: string, now = Date.now()) {
  const running = await orm.select().from(timeEntriesTable).where(and(eq(timeEntriesTable.user_id, userId), runningEntries()));
  for (const e of running) {
    await orm.update(timeEntriesTable).set({ end: Math.max(now, e.start) }).where(eq(timeEntriesTable.id, e.id));
    await refreshTotal(e.page_id, e.row_id, e.field_id);
  }
  // The timer's Live Activity on the person's phones (modules/mobile/live-activity-push.ts).
  if (running.length) await markLiveActivity(userId, "timer");
}

// #1030: "Timer gestartet · Rückgängig" – how long after starting a timer
// time.undoStart still takes it back.
export const UNDO_START_MS = 2 * 60_000;

const target = z.object({ rowId: z.uuid(), fieldId: z.string().min(1).max(500) });
// A time property can carry its own read and write rule (and is hidden
// with the estimate it reads, modules/record-access/field-access.ts): its entries and total
// only for people who may read it, its timer only for those who may write it.
async function assertTimeWritable(user: Identity, page: Page, fieldId: string) {
  await assertFieldsWritable(user, page, await fieldsOf(page.id), [fieldId]);
}

async function requireTrackingTarget(user: Identity, page: Page, rowId: string, fieldId: string) {
  await requireRow(user, page.id, rowId, true);
  const fields = await fieldsOf(page.id);
  if (!fields.some((f) => f.id === fieldId && f.type === "time")) throw new HttpError(400, "Keine Eigenschaft für Zeiterfassung.");
  await assertTimeWritable(user, page, fieldId);
}

// #1774: owners of the database add time for other members of the workspace
// (freelancers who do not track theirs). It counts as that person's time;
// the entry says who added it. A guest sees nobody else of the workspace.
const mayAddForOthers = async (user: Identity, page: Page) => (await pageRole(user, page)) === "owner" && !(await isGuest(user, page.workspace_id));
async function assertAddsFor(user: Identity, page: Page, rowId: string, personId: string) {
  if (!(await mayAddForOthers(user, page))) throw new HttpError(403, "Nur Verantwortliche der Datenbank tragen Zeit für andere nach.");
  const [member] = await orm
    .select({ id: usersTable.id })
    .from(membersTable)
    .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
    .where(and(eq(membersTable.workspace_id, page.workspace_id), eq(membersTable.user_id, personId), eq(usersTable.disabled, 0)))
    .limit(1);
  if (!member) throw new HttpError(404, "Person nicht gefunden.");
  if (!(await mayHear(personId, page, rowId))) throw new HttpError(400, "Diese Person kann den Eintrag nicht öffnen. Gib ihn zuerst für sie frei.");
}

export async function timeCommand(user: Identity, page: Page, action: string, input: Parameters<CommandRunner>[1]) {
  if (action === "time.start") {
    const { rowId, fieldId } = target.parse(input);
    await requireTrackingTarget(user, page, rowId, fieldId);
    // The timer it stops ends exactly when the new one starts: that is how
    // time.undoStart finds it again (#1030).
    const now = Date.now();
    await stopRunning(user.id, now);
    const entryId = id();
    await orm.insert(timeEntriesTable).values({ id: entryId, page_id: page.id, row_id: rowId, field_id: fieldId, user_id: user.id, start: now });
    await markLiveActivity(user.id, "timer");
    return { ...(await recordTime(user, page, rowId, fieldId)), entryId };
  }
  if (action === "time.undoStart") return await undoStart(user, page, z.uuid().parse(input.entryId));
  if (action === "time.stop") {
    const { rowId, fieldId } = target.parse(input);
    await requireRow(user, page.id, rowId, true);
    await stopRunning(user.id);
    return await recordTime(user, page, rowId, fieldId);
  }
  if (action === "time.add") {
    const b = target
      .extend({
        minutes: z.number().int().min(1).max(24 * 60),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        note: z.string().trim().max(300).default(""),
        // The person's time zone (IANA); without it the server's.
        zone: z.string().max(100).optional(),
        // Whose time it is (#1774): someone else only for owners of the database.
        userId: z.uuid().optional(),
      })
      .parse(input);
    await requireTrackingTarget(user, page, b.rowId, b.fieldId);
    const start = manualEntryStart(b.date, b.minutes, b.zone);
    if (start === null) throw new HttpError(400, "Ungültiges Datum.");
    const person = b.userId ?? user.id;
    if (person !== user.id) await assertAddsFor(user, page, b.rowId, person);
    await orm.insert(timeEntriesTable).values({
      id: id(),
      page_id: page.id,
      row_id: b.rowId,
      field_id: b.fieldId,
      user_id: person,
      start,
      end: start + b.minutes * 60_000,
      note: b.note,
      added_by: person === user.id ? null : user.id,
    });
    await refreshTotal(page.id, b.rowId, b.fieldId);
    return await recordTime(user, page, b.rowId, b.fieldId);
  }
  if (action === "time.delete") {
    const entryId = z.uuid().parse(input.entryId);
    const [entry] = await orm
      .select()
      .from(timeEntriesTable)
      .where(and(eq(timeEntriesTable.id, entryId), eq(timeEntriesTable.page_id, page.id)))
      .limit(1);
    if (!entry) throw new HttpError(404, "Zeiteintrag nicht gefunden.");
    await requireRow(user, page.id, entry.row_id, true);
    await assertTimeWritable(user, page, entry.field_id);
    // Own entries; owners of the database may correct everyone's.
    if (entry.user_id !== user.id && (await pageRole(user, page)) !== "owner")
      throw new HttpError(403, "Nur eigene Zeiteinträge löschen.");
    await orm.delete(timeEntriesTable).where(eq(timeEntriesTable.id, entryId));
    await refreshTotal(page.id, entry.row_id, entry.field_id);
    return await recordTime(user, page, entry.row_id, entry.field_id);
  }
  throw new HttpError(400, "Unbekannte Aktion.");
}

// #1030: takes back a timer started by mistake – the entry it created goes
// (it never counted: the total holds finished entries only), and the timer
// that starting it stopped runs on as if it had never been stopped (its
// entry is open again, so no time is lost). Only the person who started it,
// only that entry, only while it still runs and within UNDO_START_MS;
// anything else is refused and nothing changes.
async function undoStart(user: Identity, page: Page, entryId: string, now = Date.now()) {
  const t = timeEntriesTable;
  const [entry] = await orm.select().from(t).where(and(eq(t.id, entryId), eq(t.page_id, page.id), eq(t.user_id, user.id))).limit(1);
  if (!entry) throw new HttpError(404, "Zeiteintrag nicht gefunden.");
  await requireRow(user, page.id, entry.row_id, true);
  await assertTimeWritable(user, page, entry.field_id);
  if (entry.end !== null) throw new HttpError(409, "Der Timer läuft nicht mehr – lösch den Zeiteintrag bei Bedarf im Eintrag.");
  if (now - entry.start > UNDO_START_MS)
    throw new HttpError(409, "Der Timer läuft schon zu lange, um ihn zurückzunehmen – stopp ihn und lösch den Zeiteintrag im Eintrag.");
  // The timer it stopped: mine, ended at the moment this one started.
  const [previous] = await orm
    .select()
    .from(t)
    .where(and(eq(t.user_id, user.id), eq(t.end, entry.start), ne(t.id, entry.id), lte(t.start, entry.start)))
    .orderBy(desc(t.start))
    .limit(1);
  await orm.delete(t).where(eq(t.id, entry.id));
  let resumed: { pageId: string; rowId: string; fieldId: string; start: number } | null = null;
  // Only while no other timer of mine runs (one per person), it was not
  // marked billed meanwhile and I may still work on its record; otherwise it
  // stays stopped at that moment (its time counted).
  const [stillRunning] = await orm.select({ id: t.id }).from(t).where(and(eq(t.user_id, user.id), runningEntries())).limit(1);
  if (previous && !stillRunning && (previous.billing ?? "open") === "open") {
    // Raw: read as a Page for pageRole().
    const prevPage = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", previous.page_id);
    const allowed = prevPage && (await canTrack(user, prevPage, previous));
    if (allowed) {
      await orm.update(t).set({ end: null }).where(eq(t.id, previous.id));
      await refreshTotal(previous.page_id, previous.row_id, previous.field_id);
      resumed = { pageId: previous.page_id, rowId: previous.row_id, fieldId: previous.field_id, start: previous.start };
    }
  }
  await markLiveActivity(user.id, "timer");
  return { ...(await recordTime(user, page, entry.row_id, entry.field_id)), resumed };
}
async function canTrack(user: Identity, page: Page, entry: Pick<typeof timeEntriesTable.$inferSelect, "row_id" | "field_id">) {
  try {
    await requireTrackingTarget(user, page, entry.row_id, entry.field_id);
    return true;
  } catch {
    return false;
  }
}

// My running timer, for the time tracking button of database views (#963):
// which record and property it runs on, while I may still read them.
export async function runningTimer(user: Identity) {
  const [entry] = await orm
    .select()
    .from(timeEntriesTable)
    .where(and(eq(timeEntriesTable.user_id, user.id), runningEntries()))
    .orderBy(desc(timeEntriesTable.start))
    .limit(1);
  if (!entry) return null;
  // Raw: read as a Page for pageRole().
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", entry.page_id);
  if (!page || !(await pageRole(user, page))) return null;
  if ((await hiddenRowIds(user, page)).has(entry.row_id) || (await hiddenFieldsFor(user, page)).has(entry.field_id)) return null;
  return { pageId: entry.page_id, rowId: entry.row_id, fieldId: entry.field_id, start: entry.start };
}

// Entries of one record, newest first, and whether my timer runs here.
export async function recordTime(user: Identity, page: Page, rowId: string, fieldId: string) {
  await requireRow(user, page.id, rowId);
  if ((await hiddenFieldsFor(user, page)).has(fieldId)) throw new HttpError(404, "Eigenschaft fehlt.");
  const owner = (await pageRole(user, page)) === "owner";
  const adder = alias(usersTable, "adder");
  const entries = await orm
    .select({ ...getTableColumns(timeEntriesTable), name: usersTable.name, added_name: adder.name })
    .from(timeEntriesTable)
    .leftJoin(usersTable, eq(usersTable.id, timeEntriesTable.user_id))
    .leftJoin(adder, eq(adder.id, timeEntriesTable.added_by))
    .where(and(eq(timeEntriesTable.row_id, rowId), eq(timeEntriesTable.field_id, fieldId)))
    .orderBy(desc(timeEntriesTable.start))
    .limit(200);
  const now = Date.now();
  return {
    total: entries.reduce((sum, e) => sum + entrySeconds(e.start, e.end, now), 0),
    running: entries.find((e) => e.end === null && e.user_id === user.id)?.start ?? null,
    others: entries.filter((e) => e.end === null && e.user_id !== user.id).map((e) => e.name),
    // Whom time can be added for (#1774); whether they may open the record is checked then.
    people: (await mayAddForOthers(user, page))
      ? await orm
          .select({ id: usersTable.id, name: usersTable.name })
          .from(membersTable)
          .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
          .where(and(eq(membersTable.workspace_id, page.workspace_id), ne(usersTable.id, user.id), eq(usersTable.disabled, 0)))
          .orderBy(sql`lower(${usersTable.name})`)
          .limit(500)
      : [],
    entries: entries.map((e) => ({
      id: e.id,
      name: e.name || "",
      mine: e.user_id === user.id,
      // Own entries; owners of the database correct everyone's (time.delete).
      deletable: e.user_id === user.id || owner,
      addedBy: e.added_by ? e.added_name || "?" : null,
      start: e.start,
      end: e.end,
      seconds: entrySeconds(e.start, e.end, now),
      note: e.note,
    })),
  };
}

// Hours per person and week (Monday) over the last weeks, for a database.
export async function timeReport(user: Identity, pageId: string, weeks = 8) {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  const hidden = await hiddenRowIds(user, page);
  // Time properties hidden from this person count for nobody here.
  const hiddenFields = await hiddenFieldsFor(user, page);
  const first = monday(Date.now());
  first.setDate(first.getDate() - 7 * (weeks - 1));
  const entries = (await orm
    .select({ ...getTableColumns(timeEntriesTable), name: usersTable.name, cells: rowsTable.cells })
    .from(timeEntriesTable)
    .innerJoin(rowsTable, eq(rowsTable.id, timeEntriesTable.row_id))
    .leftJoin(usersTable, eq(usersTable.id, timeEntriesTable.user_id))
    .where(and(eq(timeEntriesTable.page_id, pageId), gte(timeEntriesTable.start, first.getTime())))).filter((e) => !hidden.has(e.row_id) && !hiddenFields.has(e.field_id));
  const fields = await fieldsOf(pageId);
  const title = fields[0];
  const weekKeys = Array.from({ length: weeks }, (_, i) => {
    const d = new Date(first);
    d.setDate(d.getDate() + 7 * i);
    return localDay(d);
  });
  const people = new Map<string, { name: string; weeks: Record<string, number>; total: number }>();
  const records = new Map<string, { title: string; seconds: number; estimate: number | null }>();
  for (const e of entries) {
    const week = localDay(monday(e.start));
    const person = people.get(e.user_id) || { name: e.name || "?", weeks: {}, total: 0 };
    const s = entrySeconds(e.start, e.end);
    person.weeks[week] = (person.weeks[week] || 0) + s;
    person.total += s;
    people.set(e.user_id, person);
    const cells = JSON.parse(e.cells);
    const field = fields.find((f) => f.id === e.field_id);
    const estimate = field?.estimateField ? Number(cells[field.estimateField]) : NaN;
    const record = records.get(e.row_id) || { title: cellText(cells[title?.id || "title"]), seconds: 0, estimate: Number.isFinite(estimate) ? estimate * 3600 : null };
    record.seconds += s;
    records.set(e.row_id, record);
  }
  return {
    weeks: weekKeys,
    people: [...people.values()].sort((a, b) => b.total - a.total),
    records: [...records.values()].sort((a, b) => b.seconds - a.seconds).slice(0, 50),
  };
}
