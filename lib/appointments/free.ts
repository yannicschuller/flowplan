// Whether a member is free (#1655): what an appointment type offers
// (./slots.ts) without what is taken – their meetings and calendars as
// "finding a time" reads them (lib/scheduling/freebusy.ts, with its further
// sources), other bookings with their buffers, times held for someone who
// has not clicked yet, the bookings of a day and the room.
//
// openTimes answers for the page and for a single time alike, so both go by
// the same rules. A time is only given away through inTurn(): it asks
// calendars outside of Flowplan first (askCalendars – a request to another
// server never runs inside a transaction), then takes the host's turn
// inside one and looks again. Two people asking for the same time wait for
// each other there; the second one finds it taken.
import { all, lockFor, one, transaction } from "../db";
import { HttpError } from "../auth";
import { busyOfPeople } from "../scheduling/freebusy";
import { heldSlots, lockRoom } from "../rooms/store";
import { isFree } from "./calendars";
import type { TypeConfig } from "./config";
import { clear, dayOf, dayStart, offeredStarts, type Span } from "./slots";
import type { BookingRow } from "./store";

const MINUTE = 60_000;
export const TAKEN = "Diese Zeit ist leider nicht mehr frei. Bitte wähle eine andere.";

// What is asked about: the type's settings and whose time it is.
export type Asked = { hostId: string; workspaceId: string; typeId: string | null; config: TypeConfig };
export type Options = {
  now?: number;
  // A booking being confirmed or moved does not stand in its own way.
  except?: Pick<BookingRow, "id" | "meeting_id">;
  // When the visitor chose the time: the notice counts from there.
  asked?: number;
  // When their calendars outside of Flowplan are busy (./calendars.ts), for
  // the overview; a single time is asked for in askCalendars.
  outside?: Span[];
};

const ACTIVE = "(b.state='confirmed' OR (b.state='held' AND b.hold_until>?))";

export async function openTimes(a: Asked, from: number, to: number, { now = Date.now(), except, asked = now, outside = [] }: Options = {}): Promise<number[]> {
  const c = a.config;
  const starts = offeredStarts(c, from, to, now, asked);
  if (!starts.length) return [];
  const before = c.bufferBefore * MINUTE,
    after = c.bufferAfter * MINUTE,
    length = c.duration * MINUTE;
  const lo = starts[0] - before,
    hi = starts[starts.length - 1] + length + after;
  const own = except?.id ?? "";
  // Meetings, calendars and further sources: the buffers stay free of them.
  const busy: Span[] = (await busyOfPeople([a.hostId], a.workspaceId, lo, hi, { except: except?.meeting_id ?? undefined })).get(a.hostId)?.busy ?? [];
  // Other bookings: theirs or ours, whichever buffer is longer.
  const widest = 240 * MINUTE;
  const bookings = await all<{ starts_at: number; ends_at: number; buffer_before: number; buffer_after: number }>(
    `SELECT b.starts_at,b.ends_at,b.buffer_before,b.buffer_after FROM appt_bookings b WHERE b.host_id=? AND b.id<>? AND b.starts_at<? AND b.ends_at>? AND ${ACTIVE}`,
    a.hostId,
    own,
    hi + widest,
    lo - widest,
    now,
  );
  const plain: Span[] = [...busy, ...outside, ...bookings.map((b): Span => [Number(b.starts_at), Number(b.ends_at)])];
  const padded: Span[] = bookings.map((b) => [Number(b.starts_at) - b.buffer_before * MINUTE, Number(b.ends_at) + b.buffer_after * MINUTE]);
  const room: Span[] = [];
  if (c.roomId) {
    const mine = except?.meeting_id ? await one<{ id: string }>("SELECT id FROM room_bookings WHERE meeting_id=?", except.meeting_id) : undefined;
    for (const s of await heldSlots(c.roomId, lo, hi, now, mine?.id)) room.push([Number(s.start_ms), Number(s.end_ms)]);
    for (const b of await all<{ starts_at: number; ends_at: number }>("SELECT starts_at,ends_at FROM appt_bookings WHERE room_id=? AND id<>? AND state='held' AND hold_until>? AND starts_at<? AND ends_at>?", c.roomId, own, now, hi, lo))
      room.push([Number(b.starts_at), Number(b.ends_at)]);
  }
  // Days that already have as many bookings of this type as allowed.
  const full = new Map<string, number>();
  const zone = c.timeZone;
  if (c.perDay && a.typeId)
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
  return starts.filter(
    (s) =>
      clear(plain, s - before, s + length + after) &&
      clear(padded, s, s + length) &&
      clear(room, s, s + length) &&
      (!full.size || (full.get(dayOf(s, zone).toString()) ?? 0) < c.perDay),
  );
}

// Calendars outside of Flowplan asked for exactly this time, live: false
// when one says it is taken. Registered once; may go over the network.
export type CalendarCheck = (hostId: string, start: number, end: number, except?: Options["except"]) => Promise<boolean>;
const checks = ((globalThis as { flowplanCalendarChecks?: Set<CalendarCheck> }).flowplanCalendarChecks ??= new Set());
export function registerCalendarCheck(check: CalendarCheck) {
  checks.add(check);
  return () => void checks.delete(check);
}
async function askCalendars(a: Asked, start: number, options: Options) {
  const c = a.config;
  // The connected calendars (#1666), then what else registered.
  for (const check of [isFree, ...checks])
    if (!(await check(a.hostId, start - c.bufferBefore * MINUTE, start + (c.duration + c.bufferAfter) * MINUTE, options.except))) throw new HttpError(409, TAKEN);
}

// The one way to a time. The body runs in a transaction, in this host's
// turn; it reads again what it needs – anything from before may be outdated
// by now – and calls mustBeFree before it writes.
export async function inTurn<T>(a: Asked, start: number, options: Options, body: (mustBeFree: (a: Asked, options: Options) => Promise<void>) => Promise<T>): Promise<T> {
  await askCalendars(a, start, options);
  return await transaction(async () => {
    await lockFor(`appointments:${a.hostId}`);
    return await body(async (current, now) => {
      if (current.config.roomId) await lockRoom(current.config.roomId);
      if (!(await openTimes(current, start, start + 1, now)).includes(start)) throw new HttpError(409, TAKEN);
    });
  });
}
