// Bookings in the calendar a member chose (#1666), entered by Flowplan
// itself: made, moved and deleted with the booking. Several members of a
// team (#1656) each have their own entry, in their own calendar. What should be there is
// written with the booking, in its transaction (bookingChanged); the calendar
// is told after it, and again until it worked.
//
// The other way round nothing happens by itself: an event deleted or moved
// in the calendar becomes a question to the member, who says what happens to
// the booking (answerCalendar).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { allows } from "@/modules/calendar/calendar-mappings";
import { all, id as newId, one, run } from "@/modules/platform/db";
import { afterTransaction } from "@/modules/platform/db-driver/context";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { cancelMeeting, meetingRow, updateMeeting } from "@/modules/calls/meetings";
import { localToMs, msToLocal } from "@/modules/shared/time";
import { MAX_DURATION_MIN } from "@/modules/shared/meeting-rules";
import { meetingWhenParams } from "@/modules/shared/when-text";
import type { Identity } from "@/modules/shared/types";
import { changeEvent, enterEvent, eventTime, plannedId, removeEvent, type BookedEvent } from "./calendar-api";
import { connectionById, targetOf, tellPerson } from "./calendars";
import type { BookingChange, CalendarQuestion } from "./shared";
import { bookingById, hostsOf, meetingAddress, offerOfType, placeOf } from "./store";

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
const LEASE_MS = 5 * MINUTE;

export type EventRow = {
  id: string;
  booking_id: string | null;
  connection_id: string;
  calendar_id: string;
  event_id: string | null;
  made: number;
  attempt: number;
  gone: number;
  version: number;
  done: number;
  start_ms: number;
  end_ms: number;
  tries: number;
  next_at: number;
  lease_until: number;
  check_at: number;
  ask: "deleted" | "moved" | "day" | null;
  ask_start: number | null;
  ask_end: number | null;
  created_at: number;
};

// ---- What should be there ----

// Inside the booking's transaction: no network.
export async function bookingChanged(change: BookingChange) {
  const mark = "version=version+1,ask=NULL,ask_start=NULL,ask_end=NULL,tries=0,next_at=0";
  if (change.kind === "made" || change.kind === "handed") {
    if (change.gone) await run(`UPDATE appt_events SET ${mark},gone=1 WHERE booking_id=? AND connection_id IN (SELECT id FROM calendar_connections WHERE user_id=?)`, change.bookingId, change.gone);
    if (!(await moduleOff("calendar")))
      for (const hostId of change.hosts) {
        if (await entryOf(change.bookingId, hostId)) continue;
        const target = await targetOf(hostId);
        const conn = target && (await connectionById(target.connection_id));
        if (!target || !conn || !allows(conn, "enter")) continue;
        // Given away and back again: the entry may still be there.
        await run(
          `INSERT INTO appt_events(id,booking_id,connection_id,calendar_id,created_at) VALUES(?,?,?,?,?)
           ON CONFLICT(booking_id,connection_id) DO UPDATE SET version=appt_events.version+1,gone=0,ask=NULL,ask_start=NULL,ask_end=NULL,tries=0,next_at=0`,
          newId(),
          change.bookingId,
          target.connection_id,
          target.calendar_id,
          Date.now(),
        );
      }
  } else {
    const changes = (await run(`UPDATE appt_events SET ${mark}${change.kind === "cancelled" ? ",gone=1" : ""} WHERE booking_id=?`, change.bookingId)).changes;
    if (!changes) return;
  }
  afterTransaction(() => work());
}

// A person's entry of a booking, unless it is about to go.
export const entryOf = async (bookingId: string, userId: string) =>
  await one<EventRow>("SELECT e.* FROM appt_events e JOIN calendar_connections x ON x.id=e.connection_id WHERE e.booking_id=? AND x.user_id=? AND e.gone=0 ORDER BY e.ask IS NULL,e.created_at,e.id LIMIT 1", bookingId, userId);
const personOf = async (row: EventRow) => (await connectionById(row.connection_id))?.user_id;

// ---- Telling the calendar ----

const runtime: typeof globalThis & { flowplanEntering?: Promise<void> } = globalThis;
// One worker per process; what is queued meanwhile is picked up by it or by
// a second look afterwards.
export function work(now = Date.now()): Promise<void> {
  const before = runtime.flowplanEntering ?? Promise.resolve();
  const next = before.then(() => enterDue(now)).catch((error) => console.error("Appointment calendar entries", error));
  runtime.flowplanEntering = next;
  return next;
}
async function enterDue(now: number) {
  if (await moduleOff("calendar")) return;
  for (const { id } of await all<{ id: string }>("SELECT id FROM appt_events WHERE done<version AND next_at<=? AND lease_until<=? ORDER BY next_at,created_at LIMIT 200", now, now)) {
    if (!(await run("UPDATE appt_events SET lease_until=? WHERE id=? AND lease_until<=? AND done<version", Date.now() + LEASE_MS, id, Date.now())).changes) continue;
    const row = await one<EventRow>("SELECT * FROM appt_events WHERE id=?", id);
    if (!row) continue;
    try {
      await enter(row);
      // What it said before may still be in the overview's cache.
      await run("UPDATE appt_calendars SET tried_at=NULL WHERE connection_id=? AND calendar_id=? AND busy=1", row.connection_id, row.calendar_id);
      await run("UPDATE appt_events SET lease_until=0 WHERE id=?", id);
    } catch (error) {
      console.error("Appointment calendar entry", error instanceof HttpError ? error.status : error instanceof Error ? error.message : "failed");
      await again(row);
    }
  }
}
async function enter(row: EventRow) {
  const conn = await connectionById(row.connection_id);
  if (!conn) return;
  const b = row.booking_id && !row.gone ? await bookingById(row.booking_id) : null;
  const m = b?.meeting_id ? await meetingRow(b.meeting_id) : undefined;
  if (row.gone || !b || !m) {
    if (row.event_id) await removeEvent(conn, row.calendar_id, row.event_id);
    await run("DELETE FROM appt_events WHERE id=? AND version=?", row.id, row.version);
    return;
  }
  const link = meetingAddress(m.id);
  const place = placeOf(b);
  const event: BookedEvent = { title: m.title, place: place.kind === "call" ? link : place.value, link, start: b.starts_at, end: b.ends_at };
  let { event_id: eventId, attempt } = row;
  let there = !!row.made && !!eventId && (await changeEvent(conn, row.calendar_id, eventId, event));
  if (!there) {
    // Deleted there while the booking moved here: a new one.
    if (row.made) attempt++;
    const key = `${row.id}${attempt}`;
    // Known before it is there, so the calendar's sync does not take it for
    // somebody else's.
    eventId = plannedId(conn, row.calendar_id, key);
    await run("UPDATE appt_events SET event_id=?,made=0,attempt=? WHERE id=?", eventId, attempt, row.id);
    eventId = await enterEvent(conn, row.calendar_id, key, event);
    there = true;
  }
  // Changed again meanwhile: `done` stays behind, and it is written once more.
  await run("UPDATE appt_events SET event_id=?,made=1,done=?,start_ms=?,end_ms=?,tries=0,check_at=? WHERE id=?", eventId, row.version, b.starts_at, b.ends_at, Date.now() + 10 * MINUTE, row.id);
}
// Waits longer each time (1, 2, 4 … minutes, at most an hour). After about
// an hour the member learns that it is not in their calendar; once.
async function again(row: EventRow) {
  const now = Date.now();
  const tries = row.tries + 1;
  await run("UPDATE appt_events SET tries=?,next_at=?,lease_until=0 WHERE id=? AND version=?", tries, now + Math.min(HOUR, MINUTE * 2 ** Math.min(row.tries, 6)), row.id, row.version);
  await run("UPDATE appt_events SET lease_until=0 WHERE id=?", row.id);
  const b = row.booking_id ? await bookingById(row.booking_id) : null;
  if (row.gone || !b) {
    // Not deleted for two weeks: left there.
    if (tries > 340) await run("DELETE FROM appt_events WHERE id=?", row.id);
    return;
  }
  // Over by now: nothing to enter any more.
  if (b.ends_at < now) {
    await run("UPDATE appt_events SET done=version WHERE id=?", row.id);
    return;
  }
  const m = tries === 7 && b.meeting_id ? await meetingRow(b.meeting_id) : undefined;
  const person = m && (await personOf(row));
  if (m && person)
    await tellPerson(person, {
      subtype: "booking_entry",
      body: `Nicht in deinem Kalender: ${m.title}`,
      link: `#meeting/${m.id}`,
      params: { meeting: m.title, ...meetingWhenParams(Number(m.starts_at), m.duration_min, m.time_zone) },
    });
}

// ---- What became of it there ----

const toMinute = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;
// Upcoming bookings as they are in the calendar by now: those of the next
// week every ten minutes, later ones every hour.
export async function checkEntered(now = Date.now()) {
  if (await moduleOff("calendar")) return;
  const rows = await all<EventRow>("SELECT * FROM appt_events WHERE made=1 AND gone=0 AND done=version AND booking_id IS NOT NULL AND start_ms>? AND check_at<=? ORDER BY check_at LIMIT 300", now, now);
  // Each account one after the other, several accounts side by side.
  const accounts = [...new Set(rows.map((r) => r.connection_id))];
  for (let i = 0; i < accounts.length; i += 5)
    await Promise.all(
      accounts.slice(i, i + 5).map(async (cid) => {
        const conn = await connectionById(cid);
        if (!conn) return;
        for (const row of rows.filter((r) => r.connection_id === cid)) {
          const next = now + (Number(row.start_ms) - now < 7 * DAY ? 10 * MINUTE : HOUR);
          try {
            await compare(row, await eventTime(conn, row.calendar_id, row.event_id!), next);
          } catch {
            // Not reached: nothing is known, nothing is asked.
            await run("UPDATE appt_events SET check_at=? WHERE id=?", next, row.id);
          }
        }
      }),
    );
}
async function compare(row: EventRow, found: Awaited<ReturnType<typeof eventTime>>, next: number) {
  const start = found && !found.allDay ? toMinute(found.start) : null,
    end = found && !found.allDay ? toMinute(found.end) : null;
  const ask = !found ? "deleted" : found.allDay ? "day" : start === Number(row.start_ms) && end === Number(row.end_ms) ? null : "moved";
  const known = row.ask === ask && (ask !== "moved" || (Number(row.ask_start) === start && Number(row.ask_end) === end));
  const kept = (await run("UPDATE appt_events SET check_at=?,ask=?,ask_start=?,ask_end=? WHERE id=? AND version=?", next, ask, start, end, row.id, row.version)).changes;
  if (known || !ask || !kept) return;
  const b = await bookingById(row.booking_id!);
  const m = b?.meeting_id ? await meetingRow(b.meeting_id) : undefined;
  const person = await personOf(row);
  if (!b || !m || !person) return;
  await tellPerson(person, {
    subtype: "booking_ask",
    body: `${ask === "deleted" ? "Im Kalender gelöscht" : "Im Kalender verschoben"}: ${m.title}`,
    link: `#meeting/${m.id}`,
    params: { meeting: m.title, found: ask, ...(ask === "moved" && meetingWhenParams(start!, Math.max(1, Math.round((end! - start!) / MINUTE)), m.time_zone)) },
  });
}

// ---- The member's answer ----

const movable = (r: Pick<EventRow, "ask" | "ask_start" | "ask_end">, now: number) => {
  const minutes = (Number(r.ask_end) - Number(r.ask_start)) / MINUTE;
  return r.ask === "moved" && Number(r.ask_start) > now && minutes >= 5 && minutes <= MAX_DURATION_MIN;
};
// Each member is only asked about their own calendar.
export async function questionOf(bookingId: string, userId: string, now = Date.now()): Promise<CalendarQuestion | null> {
  const r = await entryOf(bookingId, userId);
  return r?.ask && Number(r.start_ms) > now ? { found: r.ask, start: Number(r.ask_start ?? 0), end: Number(r.ask_end ?? 0), canMove: movable(r, now) } : null;
}

const answerInput = z.object({ bookingId: z.uuid(), answer: z.enum(["cancel", "move", "keep"]), start: z.number().int().optional() });
// cancel: the booking, with a mail to the visitor. move: the booking to the
// time in the calendar. keep: the booking stays, the calendar gets it back.
// With several members any of them may cancel or move it for all; keeping it
// concerns only the own calendar.
export async function answerCalendar(user: Identity, input: Parameters<typeof answerInput.parse>[0], now = Date.now()) {
  const a = answerInput.parse(input);
  const b = await bookingById(a.bookingId);
  if (!b || !(await hostsOf(b)).includes(user.id)) throw new HttpError(404, "Diese Buchung gibt es nicht (mehr).");
  const row = await entryOf(b.id, user.id);
  // The answer belongs to the question that was shown.
  if (!row?.ask || !b.meeting_id || (a.answer === "move" && (!movable(row, now) || a.start !== Number(row.ask_start)))) throw new HttpError(409, "Im Kalender hat sich inzwischen etwas geändert. Bitte sieh noch einmal nach.");
  if (a.answer === "cancel") await cancelMeeting(user, { meetingId: b.meeting_id }, now);
  else if (a.answer === "move") {
    const start = Number(row.ask_start);
    const zone = (await offerOfType(b.type_id))?.config.timeZone ?? (await meetingRow(b.meeting_id))?.time_zone ?? "UTC";
    // The hour a clock change repeats cannot be written in the zone.
    const exact = localToMs(msToLocal(start, zone), zone) === start;
    await updateMeeting(user, { meetingId: b.meeting_id, start: msToLocal(start, exact ? zone : "UTC"), timeZone: exact ? zone : "UTC", duration: Math.round((Number(row.ask_end) - start) / MINUTE) }, now);
  } else {
    await run(
      `UPDATE appt_events SET version=version+1,ask=NULL,ask_start=NULL,ask_end=NULL,tries=0,next_at=0${row.ask === "deleted" ? ",made=0,event_id=NULL,attempt=attempt+1" : ""} WHERE id=? AND version=?`,
      row.id,
      row.version,
    );
    afterTransaction(() => work());
  }
  return { ok: true };
}
