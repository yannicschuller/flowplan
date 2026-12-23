// A booking follows its event (#1472): the times of a scheduled meeting
// (modules/scheduling/, series included) or of a dated record in a calendar view
// (a date property, repeating entries included) become the room's slots –
// for a year ahead, extended by the round (modules/rooms/round.ts) for series
// that go on. When the event moves, gets shorter, is skipped, deleted or
// goes to the trash, the slots follow.
//
// A meeting changes in one place, with its organizer at the screen: there a
// time at which the room is taken is refused (strict). Records change in
// many (dragged, synced calendars, imports, automations, CalDAV); triggers
// mark their booking stale and the slots are worked out before the room is
// next looked at. The change of the record stands; where somebody else has
// the room, that time has none ("taken") and its organizer is told.
import { z } from "zod";
import { all, id as newId, one, run, transaction } from "@/modules/platform/db";
import { calendarRange } from "@/modules/database-model/database-calendar";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import { Temporal, validZone } from "@/modules/shared/date-values";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { localDay, occurrenceDates, occurrenceValue, parseRecurrence } from "@/modules/shared/recurrence";
import { occurrenceStarts, parseRule } from "@/modules/shared/time";
import type { Field, Row, View } from "@/modules/shared/types";
import { tellOrganizer } from "./notify";
import { DAY, MINUTE, ROOM_TEXTS, RoomError, checkinBy, heldSlots, lockRoom, overlapping, roomChanged, roomRow, type BookingRow, type SlotRow } from "./store";

export const HORIZON_MS = 366 * DAY;
const MAX_SLOTS = 800;
export type Times = { start: number; end: number };
type Follows = Pick<BookingRow, "meeting_id" | "row_id" | "view_id" | "time_zone">;
export type EventTimes = { times: Times[]; series: boolean; pageId?: string };
const NONE: EventTimes = { times: [], series: false };

// A calendar's record: its timed start and end in [from, to), as the
// calendar shows it – an occurrence keeps its local time across a clock
// change. All-day records have no hours a room could be held for.
export function recordTimes(row: { cells: Row["cells"]; recurrence?: string | null }, fields: Field[], view: View, zone: string, from: number, to: number): EventTimes {
  const { start, end } = scheduleFields(fields, view);
  const range = calendarRange(row, fields, view, zone);
  if (!start || !range?.timed) return NONE;
  const rule = parseRecurrence(row.recurrence);
  const times: Times[] = [];
  const add = (r: Times) => {
    if (r.end > from && r.start < to && times.length < MAX_SLOTS) times.push(r);
  };
  add({ start: range.startMs, end: range.endMs });
  if (rule) {
    const first = String(row.cells[start.id]);
    const last = end ? z.string().safeParse(row.cells[end.id]).data : undefined;
    const day = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDate().toString();
    const since = Math.max(range.startMs, from - (range.endMs - range.startMs) - DAY);
    if (since < to)
      for (const date of occurrenceDates(localDay(first, zone), rule, day(since), day(to), MAX_SLOTS)) {
        const cells = { ...row.cells, [start.id]: occurrenceValue(first, first, date, zone), ...(!!end && !!last && { [end.id]: occurrenceValue(last, first, date, zone) }) };
        const shifted = calendarRange({ cells }, fields, view, zone);
        if (shifted?.timed) add({ start: shifted.startMs, end: shifted.endMs });
      }
  }
  return { times, series: !!rule };
}
// The view whose dates place a record: the one it was booked from while it
// exists, else the database's first calendar.
export function calendarView(views: View[], viewId: string | null | undefined) {
  const dated = (v: View) => v.type === "calendar" || v.type === "timeline";
  return views.find((v) => v.id === viewId && dated(v)) ?? views.find((v) => v.type === "calendar");
}
export async function eventTimes(event: Follows, from: number, to: number): Promise<EventTimes> {
  if (event.meeting_id) {
    const m = await one<{ start_local: string; time_zone: string; duration_min: number; rrule: string | null; status: string }>(
      "SELECT start_local,time_zone,duration_min,rrule,status FROM sched_meetings WHERE id=?",
      event.meeting_id,
    );
    if (!m || m.status !== "scheduled") return NONE;
    const rrule = parseRule(m.rrule);
    const times = occurrenceStarts({ ...m, rrule }, from, to, MAX_SLOTS).map((start) => ({ start, end: start + m.duration_min * MINUTE }));
    return { times, series: !!rrule };
  }
  if (!event.row_id) return NONE;
  const row = await one<{ page_id: string; cells: string; recurrence: string | null; fields: string; views: string }>(
    "SELECT r.page_id,r.cells,r.recurrence,d.fields,d.views FROM rows r JOIN pages p ON p.id=r.page_id JOIN databases d ON d.page_id=r.page_id WHERE r.id=? AND p.deleted_at IS NULL",
    event.row_id,
  );
  if (!row) return NONE;
  const fields: Field[] = JSON.parse(row.fields);
  const views: View[] = JSON.parse(row.views);
  const view = calendarView(views, event.view_id);
  if (!view) return { ...NONE, pageId: row.page_id };
  const shown = view.calendar?.timeZone;
  const zone = [shown, event.time_zone].find((z) => z && validZone(z)) ?? "UTC";
  return { ...recordTimes({ cells: JSON.parse(row.cells), recurrence: row.recurrence }, fields, view, zone, from, to), pageId: row.page_id };
}

export type SyncOptions = {
  // Refuse (409) when a new time meets somebody else's; otherwise that time
  // stays without the room.
  strict?: boolean;
  // Tell the organizer about times that got no room (nobody is at the screen).
  tell?: boolean;
};
// Works out the slots of one booking. Inside a transaction, with the room's
// lock (syncBooking takes it).
export async function syncBooking(booking: BookingRow, now: number, options: SyncOptions = {}) {
  await lockRoom(booking.room_id);
  // First: whoever is changing the event right now commits before its times
  // are read (PostgreSQL waits for that row here); a change after this one
  // marks the booking again.
  if (!(await run("UPDATE room_bookings SET stale=0 WHERE id=?", booking.id)).changes) return;
  const room = await roomRow(booking.room_id);
  if (!room || booking.display_id || booking.external) return;
  const horizon = now + HORIZON_MS;
  const event = await eventTimes(booking, now, horizon);
  const existing = await all<SlotRow>("SELECT * FROM room_slots WHERE booking_id=? AND planned_end>? ORDER BY start_ms", booking.id, now);
  const wanted = new Map(event.times.map((t) => [t.start, t]));
  let changed = false;
  for (const slot of existing)
    if (!wanted.has(Number(slot.occurrence_ms))) {
      await run("DELETE FROM room_slots WHERE id=?", slot.id);
      changed = true;
    }
  const known = new Map(existing.map((s) => [Number(s.occurrence_ms), s]));
  const held = event.times.length ? await heldSlots(room.id, now, event.times.reduce((n, t) => Math.max(n, t.end), now), now, booking.id) : [];
  const refused: Times[] = [];
  for (const t of event.times) {
    const slot = known.get(t.start);
    if (slot && Number(slot.planned_end) === t.end && slot.state !== "taken") continue;
    // Given back at the display, or nobody came: it stays that way.
    if (slot && (slot.state === "released" || slot.state === "ended")) {
      await run("UPDATE room_slots SET planned_end=? WHERE id=?", t.end, slot.id);
      continue;
    }
    // Only what is still to come can meet somebody else's time.
    const taken = overlapping(held, Math.max(t.start, now), t.end).length > 0;
    if (taken && slot?.state !== "taken") refused.push(t);
    // Longer than the room is free: it keeps the time it had.
    if (taken && slot?.state === "booked") {
      await run("UPDATE room_slots SET planned_end=? WHERE id=?", t.end, slot.id);
      continue;
    }
    const state = taken ? "taken" : "booked";
    if (slot) {
      if (slot.state === state && Number(slot.planned_end) === t.end) continue;
      await run(
        "UPDATE room_slots SET planned_end=?,end_ms=?,state=?,checkin_until=? WHERE id=?",
        t.end,
        t.end,
        state,
        slot.state === state ? slot.checkin_until : checkinBy(room, t.start, now),
        slot.id,
      );
    } else
      await run(
        "INSERT INTO room_slots(id,booking_id,room_id,occurrence_ms,planned_end,start_ms,end_ms,state,checkin_until) VALUES(?,?,?,?,?,?,?,?,?)",
        newId(),
        booking.id,
        room.id,
        t.start,
        t.end,
        t.start,
        t.end,
        state,
        checkinBy(room, t.start, now),
      );
    changed = true;
  }
  if (refused.length && options.strict) throw new RoomError(409, event.times.length > 1 ? ROOM_TEXTS.some : ROOM_TEXTS.taken, "conflict");
  await run("UPDATE room_bookings SET synced_until=?,page_id=COALESCE(?,page_id) WHERE id=?", event.series ? horizon : null, booking.row_id ? (event.pageId ?? null) : null, booking.id);
  if (refused.length && options.tell) await tellOrganizer(booking, room, "taken", refused[0]);
  if (changed) roomChanged(room.id);
}

// What changed since the room was last looked at. Before a room is read or
// booked; the round does the same for all of them. Never on an instance
// that is read-only for a move.
export async function freshen(roomIds: readonly string[], now: number) {
  if (!roomIds.length) return;
  const stale = await all<{ id: string }>(`SELECT id FROM room_bookings WHERE stale=1 AND room_id IN (${roomIds.map(() => "?").join(",")}) ORDER BY id LIMIT 200`, ...roomIds);
  if (stale.length && !(await workersPaused())) await syncStale(stale.map((b) => b.id), now);
}
export async function syncStale(ids: readonly string[], now: number) {
  for (const id of ids)
    try {
      await transaction(async () => {
        const booking = await one<BookingRow>("SELECT * FROM room_bookings WHERE id=? AND stale=1", id);
        if (booking) await syncBooking(booking, now, { tell: true });
      });
    } catch (error) {
      console.error("A room's booking could not follow its event", error);
    }
}

// Nobody checked in in time: the room is free, the event itself stays.
export async function releaseDue(now: number) {
  const due = await all<SlotRow>("SELECT * FROM room_slots WHERE state='booked' AND checkin_at IS NULL AND checkin_until<=? ORDER BY checkin_until LIMIT 200", now);
  for (const slot of due)
    await transaction(async () => {
      if (!(await run("UPDATE room_slots SET state='released' WHERE id=? AND state='booked' AND checkin_at IS NULL AND checkin_until<=?", slot.id, now)).changes) return;
      roomChanged(slot.room_id);
      // The server was down meanwhile: too late to be of use.
      if (Number(slot.end_ms) <= now) return;
      const booking = await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", slot.booking_id);
      const room = await roomRow(slot.room_id);
      if (booking && room) await tellOrganizer(booking, room, "checkin", { start: Number(slot.start_ms), end: Number(slot.end_ms) });
    });
  return due.length;
}
