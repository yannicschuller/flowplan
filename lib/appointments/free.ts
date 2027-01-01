// Whether a member is free (#1655): what an appointment type offers
// (./slots.ts) without what is taken – their meetings and calendars as
// "finding a time" reads them (lib/scheduling/freebusy.ts, with its further
// sources), other bookings with their buffers, times held for someone who
// has not clicked yet, the bookings of a day and the room.
//
// A team's type (#1656) has several hosts: "together" a time needs all of
// them, "in turn" one is enough. Asked per host in one go; who of them is
// free stays here and never leaves the server.
//
// freeHosts answers for the page and for a single time alike, so both go by
// the same rules. A time is only given away through inTurn(): it asks
// calendars outside of Flowplan first (askCalendars – a request to another
// server never runs inside a transaction), then takes the hosts' turns
// inside one and looks again. Two people asking for the same time wait for
// each other there; the second one finds it taken – or, in turn, gets
// another free member.
//
// Turns are always taken in the same order (lockTurn): a team's type, its
// hosts by id, then a one-time link (./one-time.ts), then the room. So two
// bookings never wait for each other in a circle.
import { all, inTransaction, lockFor, one, sql, tableClockNow, tablesUnchangedSince, transaction } from "../db";
import { HttpError } from "../auth";
import { busyOfPeople, mergeBlocks, type PersonBusy } from "../scheduling/freebusy";
import { heldSlots, lockRoom } from "../rooms/store";
import { isFree, overview } from "./calendars";
import type { TypeConfig } from "./config";
import { clear, dayOf, dayStart, offeredStarts, type Span } from "./slots";
import type { BookingRow } from "./store";

const MINUTE = 60_000;
export const TAKEN = "Diese Zeit ist leider nicht mehr frei. Bitte wähle eine andere.";

// What is asked about: the type's settings and whose time it is. `every`:
// all of them have to be free, else one is enough.
export type Asked = { hostIds: string[]; every: boolean; workspaceId: string; typeId: string | null; team: boolean; config: TypeConfig };
export type Options = {
  now?: number;
  // A booking being confirmed or moved does not stand in its own way.
  except?: Pick<BookingRow, "id" | "meeting_id">;
  // When the visitor chose the time: the notice counts from there.
  asked?: number;
  // When their calendars outside of Flowplan are busy (./calendars.ts), for
  // the overview; a single time is asked for in askCalendars.
  outside?: Map<string, Span[]>;
  // The time is settled and only who has it changes: neither the type's
  // hours nor the day's number nor the room are asked about.
  settled?: boolean;
  // Only a list of what may be free: busy blocks a few seconds old will do.
  list?: boolean;
};

const ACTIVE = "(b.state='confirmed' OR (b.state='held' AND b.hold_until>?))";
// Meetings and calendars are read for this many people at once.
const PEOPLE = 10;

// Busy blocks for the lists of free times: read once for the visitors who
// look at a page at the same time and in the seconds after, unless something
// they come from was written here meanwhile. Whether a time is given away
// never depends on them (inTurn reads anew).
const LISTED_MS = 5_000;
const LISTED_TABLES = ["rows", "databases", "pages", "calendar_sync_mappings", "calendar_sync_items", "sched_meetings", "sched_attendees"];
type Listed = { at: number; stamp: number; people: Promise<Map<string, PersonBusy>> };
const listed = ((globalThis as { flowplanListedBusy?: Map<string, Listed> }).flowplanListedBusy ??= new Map());
function listedBusy(hostIds: string[], workspaceId: string, from: number, to: number, except?: string) {
  if (inTransaction()) return busyOfPeople(hostIds, workspaceId, from, to, { except });
  const key = [workspaceId, from, to, except ?? "", ...hostIds].join(" ");
  const now = Date.now();
  const have = listed.get(key);
  if (have && now >= have.at && now - have.at < LISTED_MS && tablesUnchangedSince(LISTED_TABLES, have.stamp)) return have.people;
  const reading: Listed = { at: now, stamp: tableClockNow(), people: busyOfPeople(hostIds, workspaceId, from, to, { except }) };
  if (listed.size >= 200) for (const [k, v] of listed) if (now < v.at || now - v.at >= LISTED_MS) listed.delete(k);
  listed.set(key, reading);
  reading.people.catch(() => listed.get(key) === reading && listed.delete(key));
  return reading.people;
}

// Per offered start in [from, to), sorted: which hosts are free then.
export async function freeHosts(a: Asked, from: number, to: number, { now = Date.now(), except, asked = now, outside, settled = false, list = false }: Options = {}): Promise<Map<number, string[]>> {
  const c = a.config;
  let starts = settled ? [from] : [...new Set(offeredStarts(c, from, to, now, asked))].sort((x, y) => x - y);
  const out = new Map<number, string[]>();
  if (!starts.length || !a.hostIds.length) return out;
  const before = c.bufferBefore * MINUTE,
    after = c.bufferAfter * MINUTE,
    length = c.duration * MINUTE;
  const lo = starts[0] - before,
    hi = starts[starts.length - 1] + length + after;
  const own = except?.id ?? "";
  if (c.roomId && !settled) {
    const room: Span[] = [];
    const mine = except?.meeting_id ? await one<{ id: string }>("SELECT id FROM room_bookings WHERE meeting_id=?", except.meeting_id) : undefined;
    for (const s of await heldSlots(c.roomId, lo, hi, now, mine?.id)) room.push([Number(s.start_ms), Number(s.end_ms)]);
    for (const b of await all<{ starts_at: number; ends_at: number }>("SELECT starts_at,ends_at FROM appt_bookings WHERE room_id=? AND id<>? AND state='held' AND hold_until>? AND starts_at<? AND ends_at>?", c.roomId, own, now, hi, lo))
      room.push([Number(b.starts_at), Number(b.ends_at)]);
    starts = untouched(starts, room, 0, length);
  }
  // Days that already have as many bookings of this type as allowed.
  if (c.perDay && a.typeId && !settled && starts.length) {
    const full = new Map<string, number>();
    const zone = c.timeZone;
    for (const b of await all<{ starts_at: number }>(
      `SELECT b.starts_at FROM appt_bookings b WHERE b.type_id=? AND b.id<>? AND b.starts_at>=? AND b.starts_at<? AND ${ACTIVE}`,
      a.typeId,
      own,
      dayStart(dayOf(starts[0], zone), zone),
      dayStart(dayOf(starts[starts.length - 1], zone).add({ days: 1 }), zone),
      now,
    )) {
      const key = dayOf(Number(b.starts_at), zone).toString();
      full.set(key, (full.get(key) ?? 0) + 1);
    }
    if (full.size) starts = starts.filter((s) => (full.get(dayOf(s, zone).toString()) ?? 0) < c.perDay);
  }
  if (!starts.length) return out;
  // Meetings, calendars and further sources: the buffers stay free of them.
  const busy = new Map<string, Span[]>(a.hostIds.map((id) => [id, [...(outside?.get(id) ?? [])]]));
  for (let i = 0; i < a.hostIds.length; i += PEOPLE) {
    const some = a.hostIds.slice(i, i + PEOPLE),
      skip = except?.meeting_id ?? undefined;
    for (const [id, found] of await (list ? listedBusy(some, a.workspaceId, lo, hi, skip) : busyOfPeople(some, a.workspaceId, lo, hi, { except: skip }))) busy.get(id)?.push(...found.busy);
  }
  // Other bookings: theirs or ours, whichever buffer is longer.
  const widest = 240 * MINUTE;
  const people = JSON.stringify(a.hostIds);
  const padded = new Map<string, Span[]>();
  for (const b of await all<{ user_id: string; starts_at: number; ends_at: number; buffer_before: number; buffer_after: number }>(
    ["SELECT b.host_id user_id,%s FROM appt_bookings b WHERE b.host_id", "SELECT h.user_id,%s FROM appt_booking_hosts h JOIN appt_bookings b ON b.id=h.booking_id WHERE h.user_id"]
      .map((q) => `${q.replace("%s", "b.starts_at,b.ends_at,b.buffer_before,b.buffer_after")} IN ${sql.jsonValues()} AND b.id<>? AND b.starts_at<? AND b.ends_at>? AND ${ACTIVE}`)
      .join(" UNION ALL "),
    ...[0, 1].flatMap(() => [people, own, hi + widest, lo - widest, now]),
  )) {
    const start = Number(b.starts_at),
      end = Number(b.ends_at);
    busy.get(b.user_id)?.push([start, end]);
    const spans = padded.get(b.user_id) ?? [];
    spans.push([start - b.buffer_before * MINUTE, end + b.buffer_after * MINUTE]);
    padded.set(b.user_id, spans);
  }
  for (const id of a.hostIds)
    for (const s of untouched(untouched(starts, busy.get(id)!, before, length + after), padded.get(id) ?? [], 0, length)) {
      const have = out.get(s);
      if (have) have.push(id);
      else out.set(s, [id]);
    }
  if (a.every) for (const [s, ids] of out) if (ids.length < a.hostIds.length) out.delete(s);
  return new Map([...out].sort((x, y) => x[0] - y[0]));
}
// The starts (ascending) whose time, from `before` ahead to `rest` after,
// touches nothing taken. Many of both: walked through side by side.
function untouched(starts: number[], taken: Span[], before: number, rest: number): number[] {
  if (!taken.length) return starts;
  const blocks = mergeBlocks(taken, -Infinity, Infinity);
  let i = 0;
  return starts.filter((s) => {
    while (i < blocks.length && blocks[i][1] <= s - before) i++;
    return i === blocks.length || clear([blocks[i]], s - before, s + rest);
  });
}
export const openTimes = async (a: Asked, from: number, to: number, options: Options = {}): Promise<number[]> => [...(await freeHosts(a, from, to, options)).keys()];

// The free times a page lists, with the calendars outside of Flowplan. One
// that is not reached: in turn its member is left out, together – as on a
// member's own page – nothing can be booked. A team does not wait long for
// a slow one.
export async function listedTimes(a: Asked, from: number, to: number, options: Options = {}): Promise<number[]> {
  const outside = new Map<string, Span[]>();
  const failed: unknown[] = [];
  await Promise.all(
    a.hostIds.map(async (id) => {
      try {
        outside.set(id, await overview(id, from, to, options.except, a.hostIds.length > 1));
      } catch (error) {
        failed.push(error);
      }
    }),
  );
  if (failed.length && (a.every || !outside.size)) throw failed[0];
  return await openTimes({ ...a, hostIds: a.hostIds.filter((id) => outside.has(id)) }, from, to, { ...options, outside, list: true });
}

// Calendars outside of Flowplan asked for exactly this time, live: false
// when one says it is taken. Registered once; may go over the network.
export type CalendarCheck = (hostId: string, start: number, end: number, except?: Options["except"]) => Promise<boolean>;
const checks = ((globalThis as { flowplanCalendarChecks?: Set<CalendarCheck> }).flowplanCalendarChecks ??= new Set());
export function registerCalendarCheck(check: CalendarCheck) {
  checks.add(check);
  return () => void checks.delete(check);
}
// Who of the hosts has nothing in their calendars then. Refuses when that
// is not enough; one that is not reached does not count.
export async function askCalendars(a: Asked, start: number, options: Options): Promise<string[]> {
  const c = a.config;
  // In turn only those Flowplan itself knows to be free are asked about.
  const candidates = a.every ? a.hostIds : ((await freeHosts(a, start, start + 1, options)).get(start) ?? []);
  const free: string[] = [];
  const failed: unknown[] = [];
  await Promise.all(
    candidates.map(async (id) => {
      try {
        // The connected calendars (#1666), then what else registered.
        for (const check of [isFree, ...checks]) if (!(await check(id, start - c.bufferBefore * MINUTE, start + (c.duration + c.bufferAfter) * MINUTE, options.except))) return;
        free.push(id);
      } catch (error) {
        failed.push(error);
      }
    }),
  );
  if (a.every ? free.length === a.hostIds.length : free.length) return free;
  throw failed.length && free.length + failed.length === candidates.length ? failed[0] : new HttpError(409, TAKEN);
}

// In a transaction: the turn of a team's type and of everyone concerned.
export async function lockTurn(a: Pick<Asked, "team" | "typeId" | "hostIds">) {
  if (a.team && a.typeId) await lockFor(`appointment-type:${a.typeId}`);
  for (const id of [...new Set(a.hostIds)].sort()) await lockFor(`appointments:${id}`);
}

// The one way to a time. The body runs in a transaction, in these hosts'
// turn; it reads again what it needs – anything from before may be outdated
// by now – and calls mustBeFree before it writes: that answers with who is
// free (everyone, or in turn at least one).
export async function inTurn<T>(a: Asked, start: number, options: Options, body: (mustBeFree: (a: Asked, options: Options) => Promise<string[]>) => Promise<T>): Promise<T> {
  const live = new Set(await askCalendars(a, start, options));
  return await transaction(async () => {
    await lockTurn(a);
    return await body(async (current, now) => {
      if (current.config.roomId && !now.settled) await lockRoom(current.config.roomId);
      // Somebody who joined meanwhile was not asked about yet.
      const known = { ...current, hostIds: current.hostIds.filter((id) => live.has(id)) };
      if (current.every && known.hostIds.length < current.hostIds.length) throw new HttpError(409, TAKEN);
      const free = (await freeHosts(known, start, start + 1, now)).get(start);
      if (!free) throw new HttpError(409, TAKEN);
      return free;
    });
  });
}
