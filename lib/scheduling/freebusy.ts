// Finding a time (#953): when people are busy, from
//   - their scheduled meetings (organiser, or invited and not declined),
//   - their connected calendars (Google, Microsoft 365, CalDAV – the
//     events lib/calendar-sync.ts brings into the database views they
//     mapped; no request leaves the server for this),
//   - Flowplan calendars: records of calendar views in the workspace whose
//     person property names them.
// Only busy blocks leave the server – start and end, merged – never a
// title, a database, a record or which source it came from. Who switched
// it off (Settings → Profil, "In der Terminsuche zeigen") shows as
// "not shared", without blocks. Only full members of the workspace ask,
// and only about members of it. Pure parts (merge, free slots) are tested
// on their own (tests/scheduling-freebusy.test.ts).
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { HttpError } from "../auth";
import { all, one } from "../db";
import { calendarRange } from "../database-calendar";
import { personIds } from "../person-values";
import type { Field, Identity, View } from "../types";
import { fullMember, timeOf, type MeetingRow } from "./meetings";
import { occurrenceStarts } from "./time";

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

// ---- Sources ----

async function meetingBlocks(userId: string, from: number, to: number, except?: string): Promise<Block[]> {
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

type Db = { page_id: string; fields: string; views: string };
// Timed records of a database view in the window (all-day ones are dates,
// not busy hours; they are left out).
async function rowBlocks(db: Db, view: View, from: number, to: number, keep: (cells: Record<string, unknown>, fields: Field[]) => boolean): Promise<Block[]> {
  const fields = JSON.parse(db.fields) as Field[];
  const out: Block[] = [];
  const rows = await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? LIMIT 5000", db.page_id);
  for (const r of rows) {
    let cells: Record<string, unknown>;
    try {
      cells = JSON.parse(r.cells);
    } catch {
      continue;
    }
    if (!keep(cells, fields)) continue;
    const range = calendarRange({ cells } as { cells: Record<string, unknown> }, fields, view, "UTC");
    if (!range || !range.timed || range.endMs <= from || range.startMs >= to) continue;
    out.push([range.startMs, range.endMs]);
  }
  return out;
}
async function connectedBlocks(userId: string, from: number, to: number): Promise<Block[]> {
  const out: Block[] = [];
  for (const map of await all<{ page_id: string; view_id: string }>("SELECT page_id,view_id FROM calendar_sync_mappings WHERE user_id=? LIMIT 20", userId)) {
    const db = await one<Db>("SELECT page_id,fields,views FROM databases WHERE page_id=?", map.page_id);
    const view = db && (JSON.parse(db.views) as View[]).find((v) => v.id === map.view_id);
    if (db && view) out.push(...(await rowBlocks(db, view, from, to, () => true)));
  }
  return out;
}
async function assignedBlocks(userId: string, workspaceId: string, from: number, to: number): Promise<Block[]> {
  const out: Block[] = [];
  const dbs = await all<Db>("SELECT d.page_id,d.fields,d.views FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND p.deleted_at IS NULL AND d.views LIKE '%\"calendar\"%' LIMIT 50", workspaceId);
  for (const db of dbs) {
    const view = (JSON.parse(db.views) as View[]).find((v) => v.type === "calendar");
    if (!view) continue;
    const people = (JSON.parse(db.fields) as Field[]).filter((f) => f.type === "person");
    if (!people.length) continue;
    out.push(...(await rowBlocks(db, view, from, to, (cells) => people.some((f) => personIds(cells[f.id]).includes(userId)))));
  }
  return out;
}

export async function busyBlocks(userId: string, workspaceId: string, from: number, to: number, except?: string): Promise<Block[]> {
  return mergeBlocks([...(await meetingBlocks(userId, from, to, except)), ...(await connectedBlocks(userId, from, to)), ...(await assignedBlocks(userId, workspaceId, from, to))], from, to);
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
    if (person.freebusy_off && person.id !== user.id) {
      people.push({ id: person.id, name: person.name, shared: false, busy: [] });
      continue;
    }
    people.push({ id: person.id, name: person.name, shared: true, busy: await busyBlocks(person.id, q.workspaceId, q.from, q.to, q.except) });
  }
  const zone = q.timeZone && (await import("./time")).validZone(q.timeZone) ? q.timeZone : "UTC";
  const slots = q.duration ? freeSlots(people.filter((p) => p.shared).map((p) => p.busy), Math.max(q.from, Date.now()), q.to, q.duration, zone) : [];
  return { people, slots };
}
