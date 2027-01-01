// Finding a time (#953): when people are busy, from
//   - their scheduled meetings (organiser, or invited and not declined),
//   - their connected calendars (Google, Microsoft 365, CalDAV – the
//     events lib/calendar-sync.ts brings into the database views they
//     mapped; no request leaves the server for this),
//   - Flowplan calendars: records of calendar views in the workspace whose
//     person property names them,
//   - further sources registered with registerBusySource.
// A synced event marked free (transparent) is not busy; one marked out of
// office is busy and also "out" – all-day ones too, over their whole days
// in the view's time zone (the chat's "Abwesend bis …",
// lib/scheduling/calendar-status.ts).
// Only busy blocks leave the server – start and end, merged – never a
// title, a database, a record or which source it came from. Who switched
// it off (Settings → Profil, "In der Terminsuche zeigen") shows as
// "not shared", without blocks. Only full members of the workspace ask,
// and only about members of it. Pure parts (merge, free slots) are tested
// on their own (tests/scheduling-freebusy.test.ts).
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { HttpError } from "../auth";
import { all, one, sql } from "../db";
import { calendarRange } from "../database-calendar";
import { scheduleFields } from "../database-timeline";
import { calendarWindow } from "../calendar-window";
import { personIds } from "../person-values";
import type { Field, Identity, View } from "../types";
import { fullMember, timeOf, type MeetingRow } from "./meetings";
import { occurrenceStarts, validZone } from "./time";

export type Block = [number, number];
const DAY = 86_400_000;
export const FREEBUSY_MAX_DAYS = 62;
export const FREEBUSY_MAX_PEOPLE = 30;

// Overlapping and touching blocks as one, sorted, clipped to [from, to).
export function mergeBlocks(blocks: Block[], from: number, to: number): Block[] {
  const sorted = blocks
    .map(([s, e]) => [Math.max(s, from), Math.min(e, to)] as Block)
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
// weekdays between `dayStart` and `dayEnd` (hours, in `zone`), starting
// on the half hour, at most `max`.
export function freeSlots(busy: Block[][], from: number, to: number, duration: number, zone: string, opts: { dayStart?: number; dayEnd?: number; step?: number; max?: number; weekends?: boolean } = {}) {
  const { dayStart = 8, dayEnd = 18, step = 30, max = 12, weekends = false } = opts;
  const all = mergeBlocks(busy.flat(), from, to);
  const length = duration * 60_000;
  const out: number[] = [];
  let day = Temporal.Instant.fromEpochMilliseconds(from).toZonedDateTimeISO(zone).toPlainDate();
  const lastDay = Temporal.Instant.fromEpochMilliseconds(to).toZonedDateTimeISO(zone).toPlainDate();
  for (let guard = 0; guard < 400 && Temporal.PlainDate.compare(day, lastDay) <= 0 && out.length < max; guard++, day = day.add({ days: 1 })) {
    if (!weekends && day.dayOfWeek > 5) continue;
    const open = day.toPlainDateTime({ hour: dayStart }).toZonedDateTime(zone, { disambiguation: "compatible" }).epochMilliseconds;
    const close = day.toPlainDateTime({ hour: Math.min(dayEnd, 23), minute: dayEnd >= 24 ? 59 : 0 }).toZonedDateTime(zone, { disambiguation: "compatible" }).epochMilliseconds;
    for (let start = open; start + length <= close && out.length < max; start += step * 60_000) {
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

// Whole-day meetings (#1901) are dates, not busy hours, like all-day records.
async function meetingBlocks(map: Collected, userIds: string[], from: number, to: number, rule: MeetingRule, except?: string) {
  const answers = rule === "invited" ? "a.response<>'declined'" : "a.response IN ('accepted','tentative')";
  const people = JSON.stringify(userIds);
  const rows = await all<MeetingRow>(
    `SELECT m.* FROM sched_meetings m WHERE m.status='scheduled' AND m.all_day=0 AND m.starts_at<? AND (m.ends_at IS NULL OR m.ends_at>?)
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
    const blocks = occurrenceStarts(timeOf(m), from, to, 500).map((s) => [s, s + m.duration_min * 60_000] as Block);
    for (const u of who) slot(map, u).busy.push(...blocks);
  }
}

type Db = { page_id: string; fields: string; views: string };
// The instants of an all-day range (first and last day, inclusive) in a zone.
export function dayRange(first: string, last: string, zone: string): Block {
  const at = (date: Temporal.PlainDate) => date.toZonedDateTime({ timeZone: zone }).epochMilliseconds;
  return [at(Temporal.PlainDate.from(first)), at(Temporal.PlainDate.from(last).add({ days: 1 }))];
}
// The day of a time in UTC, within what a date property can hold.
const isoDay = (ms: number) => new Date(Math.min(Math.max(ms, FIRST_MS), LAST_MS)).toISOString().slice(0, 10);
const FIRST_MS = Date.UTC(1000, 0, 1),
  LAST_MS = Date.UTC(9998, 0, 1);
const MAX_ROWS = 5000;
// Records of a database view in the window, each read once: timed ones
// are busy; all-day ones are dates, not busy hours, and are left out –
// unless `show` marks them out of office (then the whole days, in the
// view's time zone). `found` gets each record's block, its cells and
// whether it is out of office. `show`: how a record's event counts
// (connected calendars; else busy).
async function eachRowBlock(
  db: Db,
  view: View,
  from: number,
  to: number,
  found: (block: Block, cells: Record<string, unknown>, out: boolean) => void,
  show: Map<string, string | null> = new Map(),
) {
  const fields = JSON.parse(db.fields) as Field[];
  const zone = (view.calendar as { timeZone?: string } | undefined)?.timeZone;
  const dayZone = zone && validZone(zone) ? zone : "UTC";
  // Placed by a formula: the stored cells hold no date to be busy at.
  const { start } = scheduleFields(fields, view);
  const within = calendarWindow(fields, view, { first: isoDay(from), last: isoDay(to) }, { repeating: false });
  if (!start || !within) return;
  // Only what may touch the window, by the text of its dates; the exact
  // times are compared below.
  const rows = await all<{ id: string; cells: string }>(
    `SELECT id,cells FROM rows WHERE page_id=? AND ${within.sql} ORDER BY ${sql.jsonKey("cells")},id LIMIT ${MAX_ROWS}`,
    db.page_id,
    ...within.params,
    start.id,
  );
  for (const r of rows) {
    const kind = show.get(r.id) ?? null;
    if (kind === "free") continue;
    let cells: Record<string, unknown>;
    try {
      cells = JSON.parse(r.cells);
    } catch {
      continue;
    }
    const range = calendarRange({ cells } as { cells: Record<string, unknown> }, fields, view, "UTC");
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
  const mappings = await all<{ id: string; user_id: string; page_id: string; view_id: string }>(
    `SELECT id,user_id,page_id,view_id FROM calendar_sync_mappings WHERE user_id IN ${sql.jsonValues()} LIMIT 500`,
    JSON.stringify(userIds),
  );
  const perUser = new Map<string, number>();
  for (const mapping of mappings) {
    // At most 20 calendars per person, as before.
    const n = (perUser.get(mapping.user_id) ?? 0) + 1;
    perUser.set(mapping.user_id, n);
    if (n > 20) continue;
    const db = await one<Db>("SELECT page_id,fields,views FROM databases WHERE page_id=?", mapping.page_id);
    const view = db && (JSON.parse(db.views) as View[]).find((v) => v.id === mapping.view_id);
    if (!db || !view) continue;
    const show = new Map(
      (await all<{ row_id: string; free_busy: string | null }>("SELECT row_id,free_busy FROM calendar_sync_items WHERE mapping_id=? AND free_busy IS NOT NULL", mapping.id)).map((i) => [
        i.row_id,
        i.free_busy,
      ]),
    );
    const entry = slot(map, mapping.user_id);
    await eachRowBlock(
      db,
      view,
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
  const dbs = await all<Db>("SELECT d.page_id,d.fields,d.views FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND p.deleted_at IS NULL AND d.views LIKE '%\"calendar\"%' LIMIT 50", workspaceId);
  for (const db of dbs) {
    const view = (JSON.parse(db.views) as View[]).find((v) => v.type === "calendar");
    if (!view) continue;
    const people = (JSON.parse(db.fields) as Field[]).filter((f) => f.type === "person");
    if (!people.length) continue;
    await eachRowBlock(db, view, from, to, (block, cells) => {
      const named = new Set(people.flatMap((f) => personIds(cells[f.id])));
      for (const userId of named) if (wanted.has(userId)) slot(map, userId).busy.push(block);
    });
  }
}

// Further sources of busy times (e.g. calendars read from a device): blocks
// per person in [from, to). Registered once; a failing source is skipped.
export type BusySource = (userIds: string[], workspaceId: string, from: number, to: number) => Promise<Map<string, Partial<PersonBusy>>>;
const busySources = ((globalThis as { flowplanBusySources?: Set<BusySource> }).flowplanBusySources ??= new Set());
export function registerBusySource(source: BusySource) {
  busySources.add(source);
  return () => void busySources.delete(source);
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

export async function busyBlocks(userId: string, workspaceId: string, from: number, to: number, except?: string): Promise<Block[]> {
  return (await busyOfPeople([userId], workspaceId, from, to, { except })).get(userId)!.busy;
}

export const freeBusyQuery = z
  .object({
    workspaceId: z.uuid(),
    users: z.array(z.uuid()).min(1).max(FREEBUSY_MAX_PEOPLE),
    from: z.number().int(),
    to: z.number().int(),
    duration: z.number().int().min(5).max(24 * 60).optional(),
    timeZone: z.string().max(100).optional(),
    // A meeting being moved: its own times are not "busy".
    except: z.uuid().optional(),
  })
  .refine((q) => q.to > q.from && q.to - q.from <= FREEBUSY_MAX_DAYS * DAY, "Zeitraum zu groß.");

export async function freeBusy(user: Identity, input: unknown) {
  const q = freeBusyQuery.parse(input);
  if (!(await fullMember(user, q.workspaceId))) throw new HttpError(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  const people: { id: string; name: string; shared: boolean; busy: Block[] }[] = [];
  for (const id of [...new Set(q.users)]) {
    const person = await one<{ id: string; name: string; freebusy_off: number }>(
      "SELECT u.id,u.name,u.freebusy_off FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id=? AND u.disabled=0",
      q.workspaceId,
      id,
    );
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
