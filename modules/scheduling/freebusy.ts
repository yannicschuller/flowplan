// Finding a time (#953): when people are busy, from
//   - their scheduled meetings (organiser, or invited and not declined),
//   - their connected calendars (Google, Microsoft 365, CalDAV – the
//     events modules/calendar/calendar-sync.ts brings into the database views they
//     mapped; no request leaves the server for this),
//   - Flowplan calendars: records of calendar views in the workspace whose
//     person property names them.
// Only busy blocks leave the server – start and end, merged – never a
// title, a database, a record or which source it came from. Who switched
// it off (Settings → Profil, "In der Terminsuche zeigen") shows as
// "not shared", without blocks. Only full members of the workspace ask,
// and only about members of it. Pure parts (merge, free slots) are tested
// on their own (tests/scheduling-ics.test.ts).
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, isNull, like } from "drizzle-orm";
import { all } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { calendarSyncMappingsTable } from "@/modules/platform/db-schema/calendar-sync-mappings";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { calendarRange } from "@/modules/database-model/database-calendar";
import { personIds } from "@/modules/database-model/person-values";
import type { Field, Identity, Row, View } from "@/modules/shared/types";
import { fullMember, timeOf, type MeetingRow } from "@/modules/calls/meetings";
import { occurrenceStarts, validZone } from "@/modules/shared/time";
import { MAX_DURATION_MIN, MIN_DURATION_MIN } from "@/modules/calls/meeting-rules";

type Block = [number, number];
const DAY = 86_400_000;
const FREEBUSY_MAX_DAYS = 62;
export const FREEBUSY_MAX_PEOPLE = 30;

// Overlapping and touching blocks as one, sorted, clipped to [from, to).
export function mergeBlocks(blocks: Block[], from: number, to: number): Block[] {
  const sorted = blocks
    .map<Block>(([s, e]) => [Math.max(s, from), Math.min(e, to)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  const out: Block[] = [];
  for (const b of sorted) {
    const last = out[out.length - 1];
    if (last && b[0] <= last[1]) last[1] = Math.max(last[1], b[1]);
    else out.push([b[0], b[1]]);
  }
  return out;
}

// Free times of `duration` minutes when nobody of `people` is busy: on
// weekdays between 8 and 18 o'clock (in `zone`), starting on the half hour,
// at most `max`.
export function freeSlots(busy: Block[][], from: number, to: number, duration: number, zone: string, { max = 12 }: { max?: number } = {}) {
  const DAY_START = 8, DAY_END = 18, STEP_MIN = 30;
  const all = mergeBlocks(busy.flat(), from, to);
  const length = duration * 60_000;
  const out: number[] = [];
  let day = Temporal.Instant.fromEpochMilliseconds(from).toZonedDateTimeISO(zone).toPlainDate();
  const lastDay = Temporal.Instant.fromEpochMilliseconds(to).toZonedDateTimeISO(zone).toPlainDate();
  for (let guard = 0; guard < 400 && Temporal.PlainDate.compare(day, lastDay) <= 0 && out.length < max; guard++, day = day.add({ days: 1 })) {
    if (day.dayOfWeek > 5) continue;
    const open = day.toPlainDateTime({ hour: DAY_START }).toZonedDateTime(zone, { disambiguation: "compatible" }).epochMilliseconds;
    const close = day.toPlainDateTime({ hour: DAY_END }).toZonedDateTime(zone, { disambiguation: "compatible" }).epochMilliseconds;
    for (let start = open; start + length <= close && out.length < max; start += STEP_MIN * 60_000) {
      if (start < from || start + length > to) continue;
      if (!all.some(([s, e]) => s < start + length && e > start)) out.push(start);
    }
  }
  return out;
}

// ---- Sources ----

async function meetingBlocks(userId: string, from: number, to: number, except?: string): Promise<Block[]> {
  // Raw: the whole meeting row, read as a MeetingRow.
  const rows = await all<MeetingRow>(
    `SELECT m.* FROM sched_meetings m WHERE m.status='scheduled' AND m.starts_at<? AND (m.ends_at IS NULL OR m.ends_at>?)
       AND (m.organizer_id=? OR EXISTS(SELECT 1 FROM sched_attendees a WHERE a.meeting_id=m.id AND a.user_id=? AND a.response<>'declined'))
     LIMIT 1000`,
    to,
    from,
    userId,
    userId,
  );
  const out: Block[] = [];
  for (const m of rows) {
    if (m.id === except) continue;
    for (const s of occurrenceStarts(timeOf(m), from, to, 500)) out.push([s, s + m.duration_min * 60_000]);
  }
  return out;
}

const calendarEntries = z.array(z.unknown());
const calendarField = z.object({
  id: z.string(),
  name: z.string().catch(""),
  type: z.enum(["date", "person"]),
});
function calendarFields(json: string) {
  const fields: Field[] = [];
  for (const entry of calendarEntries.parse(JSON.parse(json))) {
    const field = calendarField.safeParse(entry);
    if (field.success) fields.push(field.data);
  }
  return fields;
}

const dateFieldId = z.preprocess((id) => id || undefined, z.string().optional());
const calendarColumns = z.object({
  id: z.string().catch(""),
  name: z.string().catch(""),
  dateField: dateFieldId,
  endDateField: dateFieldId,
});
function calendarView(json: string, viewId?: string): View | undefined {
  for (const view of calendarEntries.parse(JSON.parse(json))) {
    if (!z.util.isObject(view) || (viewId === undefined ? view.type !== "calendar" : view.id !== viewId)) continue;
    const columns = calendarColumns.safeParse(view);
    if (!columns.success) return;
    return { ...columns.data, type: "calendar", filters: [], sorts: [] };
  }
}
// Timed records of a database view in the window (all-day ones are dates,
// not busy hours; they are left out).
async function rowBlocks(pageId: string, fields: Field[], view: View, from: number, to: number, keep: (cells: Row["cells"]) => boolean): Promise<Block[]> {
  const out: Block[] = [];
  const rows = await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, pageId)).limit(5000);
  for (const r of rows) {
    let cells: Row["cells"];
    try {
      cells = JSON.parse(r.cells);
    } catch {
      console.error("Free/busy: a record's cells are no JSON, left out", { database: pageId, row: r.id });
      continue;
    }
    if (!keep(cells)) continue;
    const range = calendarRange({ cells }, fields, view, "UTC");
    if (!range || !range.timed || range.endMs <= from || range.startMs >= to) continue;
    out.push([range.startMs, range.endMs]);
  }
  return out;
}
async function connectedBlocks(userId: string, from: number, to: number): Promise<Block[]> {
  const out: Block[] = [];
  const c = calendarSyncMappingsTable;
  const d = databasesTable;
  for (const map of await orm.select({ page_id: c.page_id, view_id: c.view_id }).from(c).where(eq(c.user_id, userId)).limit(20)) {
    const [db] = await orm.select({ page_id: d.page_id, fields: d.fields, views: d.views }).from(d).where(eq(d.page_id, map.page_id)).limit(1);
    const view = db && calendarView(db.views, map.view_id);
    if (db && view) out.push(...(await rowBlocks(db.page_id, calendarFields(db.fields), view, from, to, () => true)));
  }
  return out;
}
async function assignedBlocks(userId: string, workspaceId: string, from: number, to: number): Promise<Block[]> {
  const out: Block[] = [];
  const d = databasesTable;
  const p = pagesTable;
  const dbs = await orm
    .select({ page_id: d.page_id, fields: d.fields, views: d.views })
    .from(d)
    .innerJoin(p, eq(p.id, d.page_id))
    .where(and(eq(p.workspace_id, workspaceId), isNull(p.deleted_at), like(d.views, '%"calendar"%')))
    .limit(50);
  for (const db of dbs) {
    const view = calendarView(db.views);
    if (!view) continue;
    const fields = calendarFields(db.fields);
    const people = fields.filter((f) => f.type === "person");
    if (!people.length) continue;
    out.push(...(await rowBlocks(db.page_id, fields, view, from, to, (cells) => people.some((f) => personIds(cells[f.id]).includes(userId)))));
  }
  return out;
}

async function busyBlocks(userId: string, workspaceId: string, from: number, to: number, except?: string): Promise<Block[]> {
  return mergeBlocks([...(await meetingBlocks(userId, from, to, except)), ...(await connectedBlocks(userId, from, to)), ...(await assignedBlocks(userId, workspaceId, from, to))], from, to);
}

const freeBusyQuery = z
  .object({
    workspaceId: z.uuid(),
    users: z.array(z.uuid()).min(1).max(FREEBUSY_MAX_PEOPLE),
    from: z.number().int(),
    to: z.number().int(),
    duration: z.number().int().min(MIN_DURATION_MIN).max(MAX_DURATION_MIN).optional(),
    timeZone: z.string().max(100).optional(),
    // A meeting being moved: its own times are not "busy".
    except: z.uuid().optional(),
  })
  .refine((q) => q.to > q.from && q.to - q.from <= FREEBUSY_MAX_DAYS * DAY, "Zeitraum zu groß.");

export async function freeBusy(user: Identity, input: Parameters<typeof freeBusyQuery.parse>[0]) {
  const q = freeBusyQuery.parse(input);
  if (!(await fullMember(user, q.workspaceId))) throw new HttpError(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  const people: { id: string; name: string; shared: boolean; busy: Block[] }[] = [];
  for (const id of new Set(q.users)) {
    const u = usersTable;
    const m = membersTable;
    const [person] = await orm
      .select({ id: u.id, name: u.name, freebusy_off: u.freebusy_off })
      .from(m)
      .innerJoin(u, eq(u.id, m.user_id))
      .where(and(eq(m.workspace_id, q.workspaceId), eq(m.user_id, id), eq(u.disabled, 0)))
      .limit(1);
    if (!person) continue;
    // Off: nothing at all – not even that the person is free.
    if (person.freebusy_off && person.id !== user.id) {
      people.push({ id: person.id, name: person.name, shared: false, busy: [] });
      continue;
    }
    people.push({ id: person.id, name: person.name, shared: true, busy: await busyBlocks(person.id, q.workspaceId, q.from, q.to, q.except) });
  }
  const zone = q.timeZone && validZone(q.timeZone) ? q.timeZone : "UTC";
  const slots = q.duration ? freeSlots(people.filter((p) => p.shared).map((p) => p.busy), Math.max(q.from, Date.now()), q.to, q.duration, zone) : [];
  return { people, slots };
}
