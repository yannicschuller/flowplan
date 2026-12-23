// A room's external calendar (#1472): what is kept of it, how its times hold
// the room, and what the administration sees of it. The network part –
// reading the calendar and writing Flowplan's bookings into it – is
// modules/rooms/external.ts.
//
// The times of the other calendar are slots (room_slots) of one booking per
// room with `external`=1. So they count wherever a held time counts: in the
// choice of a room, on the day's list, at the display and when a series is
// booked. Nobody checks in to them and nobody ends or extends them here.
//
// Who wins when both want the room: the external calendar. A new booking
// in Flowplan is refused where that calendar is busy. When something turns
// up there later, a booking of Flowplan's that has not begun yet loses the
// room at that time ("taken"), its organizer is told and the administrators
// see it; one that is running keeps the room to its end, and both are told
// as well. When the time gets free again, the booking has the room again.
import { all, id as newId, one, run, transaction } from "@/modules/platform/db";
import { openSecret, sealSecret } from "@/modules/platform/secret-box";
import { tellOrganizer } from "./notify";
import { HOLDS, dropBooking, lockRoom, overlapping, roomChanged, roomRow, type BookingRow, type SlotRow } from "./store";
import { HORIZON_MS } from "./sync";
import type { AdminRoomCalendar } from "./types";

export type CalendarKind = "ics" | "caldav";
export type CalendarError = "auth" | "unreachable" | "not_calendar" | "too_large" | "address" | "gone" | "forbidden" | "write";
export type CalendarRow = {
  id: string;
  room_id: string;
  kind: CalendarKind;
  secret: string;
  label: string;
  host: string;
  show_details: number;
  writes: number;
  // 0, or since when the connection is ending: its events are taken out.
  closing: number;
  ctag: string;
  // Events that could not be read (an unknown repeat rule).
  skipped: number;
  // The last whole read, and the last time the calendar answered.
  read_at: number | null;
  synced_at: number | null;
  next_at: number;
  failures: number;
  lease: number;
  error: CalendarError | null;
  created_at: number;
};
// One of Flowplan's bookings in the external calendar, by its slot.
export type ExportRow = { calendar_id: string; slot_id: string; href: string; etag: string; start_ms: number; end_ms: number; title: string; rewrites: number };
export type IcsSecret = { url: string };
export type CalDavSecret = { server: string; home: string; calendar: string; username: string; password: string };

// The address of an ICS calendar is a secret as well: whoever has it reads it.
const aad = (calendarId: string) => `room-calendar:${calendarId}`;
export const sealCalendar = (calendarId: string, secret: IcsSecret | CalDavSecret) => sealSecret(JSON.stringify(secret), aad(calendarId));
export function openCalendar(row: Pick<CalendarRow, "id" | "secret">): IcsSecret | CalDavSecret | null {
  try {
    return JSON.parse(openSecret(row.secret, aad(row.id)));
  } catch {
    return null;
  }
}

export const calendarOf = async (roomId: string) => await one<CalendarRow>("SELECT * FROM room_calendars WHERE room_id=? AND closing=0", roomId);
// Without an answer for that long its times may be out of date: said where
// a room is chosen and in the administration.
export const STALE_MS = 60 * 60_000;
export const staleSince = (c: Pick<CalendarRow, "synced_at" | "created_at">, now: number) => {
  const last = Number(c.synced_at ?? c.created_at);
  return last < now - STALE_MS ? last : null;
};
export async function externalRooms(now: number): Promise<Map<string, { staleSince: number | null }>> {
  return new Map((await all<CalendarRow>("SELECT * FROM room_calendars WHERE closing=0")).map((c) => [c.room_id, { staleSince: staleSince(c, now) }]));
}
// A booking was just made: the calendar is read again right away, unless it
// was a moment ago or does not answer.
export async function readSoon(roomId: string, now: number) {
  await run("UPDATE room_calendars SET next_at=? WHERE room_id=? AND closing=0 AND failures=0 AND next_at>? AND synced_at<?", now, roomId, now, now - 60_000);
}

export type Busy = { start: number; end: number; title: string | null; organizer: string | null };
// One holder at a time: a time that begins within another goes on after it,
// one inside it is part of it.
export function oneAfterAnother(times: Busy[]): Busy[] {
  const out: Busy[] = [];
  for (const t of [...times].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const start = Math.max(t.start, out.at(-1)?.end ?? -Infinity);
    if (t.end > start) out.push({ ...t, start });
  }
  return out;
}

// The external calendar's times from now on, as they were just read.
export async function applyBusy(calendar: CalendarRow, times: Busy[], now: number): Promise<void> {
  await transaction(async () => {
    await lockRoom(calendar.room_id);
    const current = await one<CalendarRow>("SELECT * FROM room_calendars WHERE id=? AND closing=0", calendar.id);
    const room = await roomRow(calendar.room_id);
    // Disconnected meanwhile.
    if (!current || !room) return;
    let booking = await one<BookingRow>("SELECT * FROM room_bookings WHERE room_id=? AND external=1", room.id);
    if (!booking) {
      const id = newId();
      await run("INSERT INTO room_bookings(id,room_id,time_zone,external,created_at,updated_at) VALUES(?,?,?,1,?,?)", id, room.id, room.time_zone, now, now);
      booking = (await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", id))!;
    }
    const wanted = new Map(oneAfterAnother(times).filter((t) => t.end > now && t.start < now + HORIZON_MS).map((t) => [t.start, t]));
    // Titles are kept only where the room may show them.
    const text = (value: string | null) => (current.show_details && value ? value : null);
    const fresh: { start_ms: number; end_ms: number }[] = [];
    let freed = false,
      changed = false;
    for (const slot of await all<SlotRow>("SELECT * FROM room_slots WHERE booking_id=? AND end_ms>?", booking.id, now)) {
      const t = wanted.get(Number(slot.start_ms));
      if (!t) {
        await run("DELETE FROM room_slots WHERE id=?", slot.id);
        freed = changed = true;
        continue;
      }
      wanted.delete(t.start);
      const end = Number(slot.end_ms);
      if (end === t.end && slot.title === text(t.title) && slot.organizer === text(t.organizer)) continue;
      await run("UPDATE room_slots SET planned_end=?,end_ms=?,title=?,organizer=? WHERE id=?", t.end, t.end, text(t.title), text(t.organizer), slot.id);
      if (t.end < end) freed = true;
      if (t.end > end) fresh.push({ start_ms: end, end_ms: t.end });
      changed = true;
    }
    for (const t of wanted.values()) {
      // One that was over and now goes on.
      await run("DELETE FROM room_slots WHERE booking_id=? AND occurrence_ms=?", booking.id, t.start);
      await run(
        "INSERT INTO room_slots(id,booking_id,room_id,occurrence_ms,planned_end,start_ms,end_ms,state,title,organizer) VALUES(?,?,?,?,?,?,?,'booked',?,?)",
        newId(),
        booking.id,
        room.id,
        t.start,
        t.end,
        t.start,
        t.end,
        text(t.title),
        text(t.organizer),
      );
      fresh.push({ start_ms: t.start, end_ms: t.end });
      changed = true;
    }
    if (fresh.length) {
      fresh.sort((a, b) => a.start_ms - b.start_ms);
      const told = new Set<string>();
      for (const slot of await all<SlotRow>(
        `SELECT * FROM room_slots WHERE room_id=? AND booking_id<>? AND end_ms>? AND ${HOLDS} ORDER BY start_ms`,
        room.id,
        booking.id,
        now,
        now,
      )) {
        const start = Number(slot.start_ms),
          end = Number(slot.end_ms);
        const [met] = overlapping(fresh, start, end);
        if (!met) continue;
        const running = start <= now;
        if (!running) await run("UPDATE room_slots SET state='taken' WHERE id=?", slot.id);
        // Once per event, for the first of its times.
        if (told.has(slot.booking_id)) continue;
        told.add(slot.booking_id);
        const own = (await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", slot.booking_id))!;
        await tellOrganizer(own, room, running ? "overlap" : "external", running ? { start: Math.max(now, met.start_ms), end: met.end_ms } : { start, end });
      }
    }
    // What lost the room to a time that is gone gets it back.
    if (freed) await retryTaken(room.id, now);
    if (changed) roomChanged(room.id);
  });
}
const retryTaken = async (roomId: string, now: number) =>
  await run("UPDATE room_bookings SET stale=1 WHERE room_id=? AND external=0 AND EXISTS(SELECT 1 FROM room_slots s WHERE s.booking_id=room_bookings.id AND s.state='taken' AND s.end_ms>?)", roomId, now);

// Ends the connection of a room; inside a transaction with the room's lock.
// The worker takes Flowplan's events out of the calendar and then forgets it.
export async function closeCalendar(roomId: string, now: number) {
  const calendar = await calendarOf(roomId);
  if (!calendar) return false;
  const booking = await one<BookingRow>("SELECT * FROM room_bookings WHERE room_id=? AND external=1", roomId);
  if (booking) await dropBooking(booking);
  if (await one("SELECT 1 FROM room_exports WHERE calendar_id=? AND href<>'' AND end_ms>?", calendar.id, now)) await run("UPDATE room_calendars SET closing=?,next_at=0,failures=0,lease=0 WHERE id=?", now, calendar.id);
  else await run("DELETE FROM room_calendars WHERE id=?", calendar.id);
  await run("UPDATE rooms SET source='flowplan' WHERE id=?", roomId);
  await retryTaken(roomId, now);
  return true;
}

// ---- What the administrators see ----

export async function calendarStatus(now: number): Promise<Map<string, AdminRoomCalendar>> {
  const out = new Map<string, AdminRoomCalendar>();
  for (const c of await all<CalendarRow>("SELECT * FROM room_calendars WHERE closing=0")) {
    // Bookings that wanted the room at a time the external calendar has it.
    const conflicts = await all<{ start_ms: number; end_ms: number; state: string; name: string | null }>(
      `SELECT s.start_ms,s.end_ms,s.state,u.name FROM room_slots s JOIN room_bookings b ON b.id=s.booking_id LEFT JOIN users u ON u.id=b.organizer_id
       WHERE s.room_id=? AND b.external=0 AND s.state IN ('booked','taken') AND s.end_ms>?
       AND EXISTS(SELECT 1 FROM room_slots x JOIN room_bookings e ON e.id=x.booking_id WHERE e.external=1 AND x.room_id=s.room_id AND x.end_ms>s.start_ms AND x.start_ms<s.planned_end)
       ORDER BY s.start_ms LIMIT 100`,
      c.room_id,
      now,
    );
    const unwritten = await one<{ n: number }>("SELECT COUNT(*) n FROM room_exports WHERE calendar_id=? AND rewrites>=? AND end_ms>?", c.id, MAX_REWRITES, now);
    out.set(c.room_id, {
      kind: c.kind,
      label: c.label,
      host: c.host,
      showDetails: !!c.show_details,
      writes: !!c.writes,
      syncedAt: c.synced_at === null ? null : Number(c.synced_at),
      staleSince: staleSince(c, now),
      error: c.error,
      skipped: c.skipped,
      unwritten: Number(unwritten?.n ?? 0),
      conflicts: conflicts.map((s) => ({ start: Number(s.start_ms), end: Number(s.end_ms), organizer: s.name, running: s.state === "booked" })),
    });
  }
  return out;
}
// A booking that somebody changes or deletes in the external calendar is
// written again; after so many times it is left alone and counted.
export const MAX_REWRITES = 5;
