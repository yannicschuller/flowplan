// Finding a time (#953): when people are busy, from
//   - their scheduled meetings (organiser, or invited and not declined),
//   - their connected calendars (Google, Microsoft 365, CalDAV – the
//     events modules/calendar/calendar-sync.ts brings into the database views they
//     mapped; no request leaves the server for this),
//   - Flowplan calendars: records of calendar views in the workspace whose
//     person property names them,
//   - further sources registered with registerBusySource.
// A synced event marked free (transparent) is not busy; one marked out of
// office is busy and also "out" – all-day ones too, over their whole days
// in the view's time zone (the chat's "Abwesend bis …",
// modules/scheduling/calendar-status.ts).
// Only busy blocks leave the server – start and end, merged – never a
// title, a database, a record or which source it came from. Who switched
// it off (Settings → Profil, "In der Terminsuche zeigen") shows as
// "not shared", without blocks. Only full members of the workspace ask,
// and only about members of it. Pure parts (merge, free slots) are tested
// on their own (tests/scheduling-ics.test.ts).
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { all, sql } from "@/modules/platform/db";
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

export type Block = [number, number];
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

// The first time from `after` on when all of `busy` are free for
// `duration` minutes – on weekdays 8–18 in `zone`, as the suggestions –
// within `days` days; null when there is none ("Nächste freie Zeit").
export function nextFreeSlot(busy: Block[][], after: number, duration: number, zone: string, days = 28): number | null {
  return freeSlots(busy, after, after + days * DAY, duration, zone, { max: 1 })[0] ?? null;
}

// ---- Sources ----

// Busy blocks of a person; `out`: the part of them that is out of office
// (an all-day or timed event shown as "oof" in a connected calendar).
export type PersonBusy = { busy: Block[]; out: Block[] };
// Which meetings make someone busy: "invited" (finding a time) – organiser
// or invited and not declined; "attending" (the chat's status) – organiser,
// or accepted or tentative, as "Im Meeting" reads it.
type MeetingRule = "invited" | "attending";
type Collected = Map<string, { busy: Block[]; out: Block[] }>;
const slot = (map: Collected, userId: string) => {
  let entry = map.get(userId);
  if (!entry) map.set(userId, (entry = { busy: [], out: [] }));
  return entry;
};

async function meetingBlocks(map: Collected, userIds: string[], from: number, to: number, rule: MeetingRule, except?: string) {
  const answers = rule === "invited" ? "a.response<>'declined'" : "a.response IN ('accepted','tentative')";
  const people = JSON.stringify(userIds);
  // Raw: the whole meeting row, read as a MeetingRow.
  const rows = await all<MeetingRow>(
    `SELECT m.* FROM sched_meetings m WHERE m.status='scheduled' AND m.starts_at<? AND (m.ends_at IS NULL OR m.ends_at>?)
       AND (m.organizer_id IN ${sql.jsonValues()} OR EXISTS(SELECT 1 FROM sched_attendees a WHERE a.meeting_id=m.id AND a.user_id IN ${sql.jsonValues()} AND ${answers}))
     LIMIT 2000`,
    to,
    from,
    people,
    people,
  );
  const wanted = new Set(userIds);
  for (const m of rows) {
    if (m.id === except) continue;
    const who = new Set<string>();
    if (m.organizer_id && wanted.has(m.organizer_id)) who.add(m.organizer_id);
    for (const a of await all<{ user_id: string }>(`SELECT a.user_id FROM sched_attendees a WHERE a.meeting_id=? AND a.user_id IS NOT NULL AND ${answers}`, m.id))
      if (wanted.has(a.user_id)) who.add(a.user_id);
    if (!who.size) continue;
    const blocks = occurrenceStarts(timeOf(m), from, to, 500).map<Block>((s) => [s, s + m.duration_min * 60_000]);
    for (const u of who) slot(map, u).busy.push(...blocks);
  }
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
// The view's time zone: all-day out-of-office records cover their whole
// days there.
const calendarZone = z.object({ calendar: z.object({ timeZone: z.string().optional() }).optional() }).catch({});
function calendarView(json: string, viewId?: string): { view: View; zone?: string } | undefined {
  for (const view of calendarEntries.parse(JSON.parse(json))) {
    if (!z.util.isObject(view) || (viewId === undefined ? view.type !== "calendar" : view.id !== viewId)) continue;
    const columns = calendarColumns.safeParse(view);
    if (!columns.success) return;
    return { view: { ...columns.data, type: "calendar", filters: [], sorts: [] }, zone: calendarZone.parse(view).calendar?.timeZone };
  }
}
// The instants of an all-day range (first and last day, inclusive) in a zone.
export function dayRange(first: string, last: string, zone: string): Block {
  const at = (date: Temporal.PlainDate) => date.toZonedDateTime({ timeZone: zone }).epochMilliseconds;
  return [at(Temporal.PlainDate.from(first)), at(Temporal.PlainDate.from(last).add({ days: 1 }))];
}
// Records of a database view in the window, each read once: timed ones
// are busy; all-day ones are dates, not busy hours, and are left out –
// unless `show` marks them out of office (then the whole days, in the
// view's time zone). `found` gets each record's block, its cells and
// whether it is out of office. `show`: how a record's event counts
// (connected calendars; else busy).
async function eachRowBlock(
  pageId: string,
  fields: Field[],
  { view, zone }: { view: View; zone?: string },
  from: number,
  to: number,
  found: (block: Block, cells: Row["cells"], out: boolean) => void,
  show: Map<string, string | null> = new Map(),
) {
  const dayZone = zone && validZone(zone) ? zone : "UTC";
  const rows = await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, pageId)).limit(5000);
  for (const r of rows) {
    const kind = show.get(r.id) ?? null;
    if (kind === "free") continue;
    let cells: Row["cells"];
    try {
      cells = JSON.parse(r.cells);
    } catch {
      console.error("Free/busy: a record's cells are no JSON, left out", { database: pageId, row: r.id });
      continue;
    }
    const range = calendarRange({ cells }, fields, view, "UTC");
    if (!range) continue;
    let block: Block;
    if (range.timed) block = [range.startMs, range.endMs];
    else if (kind === "oof") {
      try {
        block = dayRange(range.start, range.end, dayZone);
      } catch {
        continue;
      }
    } else continue;
    if (block[1] <= from || block[0] >= to) continue;
    found(block, cells, kind === "oof");
  }
}
async function connectedBlocks(map: Collected, userIds: string[], from: number, to: number) {
  const c = calendarSyncMappingsTable;
  const d = databasesTable;
  const mappings = await orm.select({ id: c.id, user_id: c.user_id, page_id: c.page_id, view_id: c.view_id }).from(c).where(inArray(c.user_id, userIds)).limit(500);
  const perUser = new Map<string, number>();
  for (const mapping of mappings) {
    // At most 20 calendars per person, as before.
    const n = (perUser.get(mapping.user_id) ?? 0) + 1;
    perUser.set(mapping.user_id, n);
    if (n > 20) continue;
    const [db] = await orm.select({ page_id: d.page_id, fields: d.fields, views: d.views }).from(d).where(eq(d.page_id, mapping.page_id)).limit(1);
    const calendar = db && calendarView(db.views, mapping.view_id);
    if (!db || !calendar) continue;
    // Raw: free_busy is newer than the generated table schema.
    const show = new Map(
      (await all<{ row_id: string; free_busy: string | null }>("SELECT row_id,free_busy FROM calendar_sync_items WHERE mapping_id=? AND free_busy IS NOT NULL", mapping.id)).map((i) => [
        i.row_id,
        i.free_busy,
      ]),
    );
    const entry = slot(map, mapping.user_id);
    await eachRowBlock(
      db.page_id,
      calendarFields(db.fields),
      calendar,
      from,
      to,
      (block, _cells, out) => {
        entry.busy.push(block);
        if (out) entry.out.push(block);
      },
      show,
    );
  }
}
// Flowplan calendars: each calendar database of the workspace read once
// for everyone asked about.
async function assignedBlocks(map: Collected, userIds: string[], workspaceId: string, from: number, to: number) {
  const wanted = new Set(userIds);
  const d = databasesTable;
  const p = pagesTable;
  const dbs = await orm
    .select({ page_id: d.page_id, fields: d.fields, views: d.views })
    .from(d)
    .innerJoin(p, eq(p.id, d.page_id))
    .where(and(eq(p.workspace_id, workspaceId), isNull(p.deleted_at), like(d.views, '%"calendar"%')))
    .limit(50);
  for (const db of dbs) {
    const calendar = calendarView(db.views);
    if (!calendar) continue;
    const fields = calendarFields(db.fields);
    const people = fields.filter((f) => f.type === "person");
    if (!people.length) continue;
    await eachRowBlock(db.page_id, fields, calendar, from, to, (block, cells) => {
      const named = new Set(people.flatMap((f) => personIds(cells[f.id])));
      for (const userId of named) if (wanted.has(userId)) slot(map, userId).busy.push(block);
    });
  }
}

// Further sources of busy times (e.g. calendars read from a device): blocks
// per person in [from, to). Registered once; a failing source is skipped.
export type BusySource = (userIds: string[], workspaceId: string, from: number, to: number) => Promise<Map<string, Partial<PersonBusy>>>;
declare global {
  var flowplanBusySources: Set<BusySource> | undefined;
}
const busySources = (globalThis.flowplanBusySources ??= new Set<BusySource>());
export function registerBusySource(source: BusySource) {
  busySources.add(source);
  return () => {
    busySources.delete(source);
  };
}

// Busy and out-of-office blocks of these people in [from, to), merged.
export async function busyOfPeople(userIds: string[], workspaceId: string, from: number, to: number, options: { except?: string; rule?: MeetingRule } = {}): Promise<Map<string, PersonBusy>> {
  const map: Collected = new Map();
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Map();
  await meetingBlocks(map, ids, from, to, options.rule ?? "invited", options.except);
  await connectedBlocks(map, ids, from, to);
  await assignedBlocks(map, ids, workspaceId, from, to);
  for (const source of busySources) {
    try {
      for (const [userId, found] of await source(ids, workspaceId, from, to)) {
        if (!ids.includes(userId)) continue;
        const entry = slot(map, userId);
        entry.busy.push(...(found.busy ?? []), ...(found.out ?? []));
        entry.out.push(...(found.out ?? []));
      }
    } catch (error) {
      console.error("Busy source failed", error);
    }
  }
  const out = new Map<string, PersonBusy>();
  for (const id of ids) {
    const entry = map.get(id);
    out.set(id, { busy: mergeBlocks(entry?.busy ?? [], from, to), out: mergeBlocks(entry?.out ?? [], from, to) });
  }
  return out;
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
    people.push({ id: person.id, name: person.name, shared: !person.freebusy_off || person.id === user.id, busy: [] });
  }
  const found = await busyOfPeople(
    people.filter((p) => p.shared).map((p) => p.id),
    q.workspaceId,
    q.from,
    q.to,
    { except: q.except },
  );
  for (const p of people) if (p.shared) p.busy = found.get(p.id)?.busy ?? [];
  const zone = q.timeZone && validZone(q.timeZone) ? q.timeZone : "UTC";
  const slots = q.duration ? freeSlots(people.filter((p) => p.shared).map((p) => p.busy), Math.max(q.from, Date.now()), q.to, q.duration, zone) : [];
  return { people, slots };
}
