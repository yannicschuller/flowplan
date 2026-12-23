// Booking a room (#1472) for a scheduled meeting (modules/calls/meetings.ts
// calls setMeetingRoom inside its command) or for a dated record of a
// calendar view (POST /api/rooms/booking), and what members see when they
// choose one: free or taken for the event's times – never who has it or
// what for. Rooms belong to the instance; a workspace books those the
// administrators opened to it.
import { z } from "zod";
import { all, id as newId, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { validZone } from "@/modules/shared/date-values";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { isGuest, memberRole } from "@/modules/workspaces/permissions";
import { recurrenceSchema } from "@/modules/shared/recurrence";
import { requireRow } from "@/modules/record-access/require-row";
import { occurrenceStarts, validLocal } from "@/modules/shared/time";
import { MAX_DURATION_MIN } from "@/modules/shared/meeting-rules";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Identity } from "@/modules/shared/types";
import { DAY, MINUTE, ROOM_TEXTS, RoomError, dropBooking, equipmentOf, heldSlots, lockRoom, overlapping, roomChanged, roomRow, type BookingRow, type RoomRow, type SlotRow } from "./store";
import { externalRooms, readSoon } from "./external-store";
import { HORIZON_MS, eventTimes, freshen, syncBooking, type Times } from "./sync";
import type { EventRoom, RoomAvailability, RoomChoice, RoomDay } from "./types";

const uuid = z.uuid();
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
const TEXTS = {
  workspace: "Keine Berechtigung für diesen Arbeitsbereich.",
  noTime: "Gib dem Termin zuerst eine Uhrzeit. Ganztägige Termine haben keinen Raum.",
  over: "Der Termin liegt in der Vergangenheit.",
  encrypted: "Für Termine in verschlüsselten Bereichen lässt sich kein Raum buchen.",
  meeting: "Dieser Eintrag gehört zu einem Meeting. Den Raum buchst du dort.",
  show: "Nur wer den Termin organisiert, kann Titel und Name im Raum zeigen.",
  notes: "Nur wer den Termin organisiert, kann die Notizen im Raum zeigen.",
};

const OPEN_TO = "(r.all_workspaces=1 OR EXISTS(SELECT 1 FROM room_workspaces w WHERE w.room_id=r.id AND w.workspace_id=?))";
async function requireMember(user: Identity, workspaceId: string) {
  if (!(await memberRole(user, workspaceId)) || (await isGuest(user, workspaceId))) fail(403, TEXTS.workspace);
}
type External = Awaited<ReturnType<typeof externalRooms>>;
const choice = (r: RoomRow, external: External): RoomChoice => ({ id: r.id, name: r.name, capacity: r.capacity, equipment: equipmentOf(r), building: r.building, floor: r.floor, checkinMin: r.checkin ? r.checkin_min : null, external: external.get(r.id) ?? null });
const roomsOf = async (workspaceId: string) => await all<RoomRow>(`SELECT r.* FROM rooms r WHERE ${OPEN_TO} ORDER BY r.position,lower(r.name),r.id LIMIT 500`, workspaceId);

export async function listRooms(user: Identity, workspaceId: string | null): Promise<{ rooms: RoomChoice[] }> {
  const wid = uuid.parse(workspaceId);
  await requireMember(user, wid);
  const external = await externalRooms(Date.now());
  return { rooms: (await roomsOf(wid)).map((r) => choice(r, external)) };
}

// ---- Free or taken ----

const zone = z.string().max(100).refine(validZone);
const timeQuery = z.object({ start: z.string().refine(validLocal), timeZone: zone, duration: z.coerce.number().int().min(5).max(MAX_DURATION_MIN), rule: recurrenceSchema.nullable().optional() });
export const availabilityQuery = z.union([
  // A meeting being planned or changed (`meetingId`: its own times are not in its way).
  timeQuery.extend({ workspaceId: uuid, meetingId: uuid.optional() }),
  z.object({ workspaceId: uuid, pageId: uuid, rowId: uuid, viewId: z.string().max(100).optional(), timeZone: zone }),
]);
export async function availability(user: Identity, input: JsonValue, now = Date.now()): Promise<{ rooms: RoomAvailability[]; times: number }> {
  const q = availabilityQuery.parse(input);
  await requireMember(user, q.workspaceId);
  let times: Times[];
  let own: string | undefined;
  if ("rowId" in q) {
    const { page } = await requireRow(user, q.pageId, q.rowId);
    if (page.workspace_id !== q.workspaceId) fail(404, "Datensatz nicht gefunden.");
    times = (await eventTimes({ meeting_id: null, row_id: q.rowId, view_id: q.viewId ?? null, time_zone: q.timeZone }, now, now + HORIZON_MS)).times;
    own = (await one<{ id: string }>("SELECT id FROM room_bookings WHERE row_id=?", q.rowId))?.id;
  } else {
    times = occurrenceStarts({ start_local: q.start, time_zone: q.timeZone, duration_min: q.duration, rrule: q.rule ?? null }, now, now + HORIZON_MS).map((start) => ({ start, end: start + q.duration * MINUTE }));
    if (q.meetingId) own = (await one<{ id: string }>("SELECT b.id FROM room_bookings b JOIN sched_meetings m ON m.id=b.meeting_id WHERE b.meeting_id=? AND m.workspace_id=?", q.meetingId, q.workspaceId))?.id;
  }
  const rooms = await roomsOf(q.workspaceId);
  await freshen(rooms.map((r) => r.id), now);
  const external = await externalRooms(now);
  const out: RoomAvailability[] = [];
  for (const room of rooms) {
    const held = times.length ? await heldSlots(room.id, now, times.reduce((n, t) => Math.max(n, t.end), now), now, own) : [];
    let taken = 0;
    const conflicts = new Map<string, { start: number; end: number }>();
    for (const t of times) {
      const hits = overlapping(held, Math.max(now, t.start), t.end);
      if (hits.length) taken++;
      for (const h of hits) if (conflicts.size < 3) conflicts.set(h.id, { start: Number(h.start_ms), end: Number(h.end_ms) });
    }
    out.push({ ...choice(room, external), times: times.length, taken, conflicts: [...conflicts.values()] });
  }
  return { rooms: out, times: times.length };
}

// The rooms of a day: when each is taken, nothing else.
export async function roomDay(user: Identity, input: JsonValue, now = Date.now()): Promise<{ rooms: RoomDay[] }> {
  const q = z.object({ workspaceId: uuid, from: z.number().int(), to: z.number().int() }).refine((b) => b.to > b.from && b.to - b.from <= 2 * DAY).parse(input);
  await requireMember(user, q.workspaceId);
  const rooms = await roomsOf(q.workspaceId);
  await freshen(rooms.map((r) => r.id), now);
  const external = await externalRooms(now);
  const out: RoomDay[] = [];
  for (const room of rooms)
    out.push({ ...choice(room, external), timeZone: room.time_zone, busy: (await heldSlots(room.id, q.from, q.to, now)).map((s) => ({ start: Number(s.start_ms), end: Number(s.end_ms) })) });
  return { rooms: out };
}

// ---- The room of an event ----

export const roomInput = z.object({
  id: uuid,
  // "Titel und Organisator im Raum zeigen".
  show: z.boolean().optional(),
  // "Notizen im Raum zeigen" (#1478).
  notes: z.boolean().optional(),
  // A series: only the times at which the room is free.
  skipTaken: z.boolean().optional(),
});
export type RoomInput = z.infer<typeof roomInput>;
type Event = { meeting_id?: string; page_id?: string; row_id?: string; view_id?: string | null; time_zone: string; workspace_id: string; organizer_id: string | null };

const bookingOf = async (e: { meeting_id?: string; row_id?: string }) =>
  e.meeting_id ? await one<BookingRow>("SELECT * FROM room_bookings WHERE meeting_id=?", e.meeting_id) : await one<BookingRow>("SELECT * FROM room_bookings WHERE row_id=?", e.row_id ?? "");

// Inside a transaction. Answers whether the room itself changed.
async function setRoom(user: Identity, event: Event, input: RoomInput | null, now: number): Promise<boolean> {
  const before = await bookingOf(event);
  if (!input) {
    if (before) await dropBooking(before);
    return !!before;
  }
  // The room it leaves needs no lock: giving back cannot collide.
  await lockRoom(input.id);
  const room = await one<RoomRow>(`SELECT r.* FROM rooms r WHERE r.id=? AND ${OPEN_TO}`, input.id, event.workspace_id);
  // One already booked stays, also when the workspace lost the room since.
  if (!room && before?.room_id !== input.id) fail((await roomRow(input.id)) ? 403 : 404, (await roomRow(input.id)) ? ROOM_TEXTS.notHere : ROOM_TEXTS.notFound);
  const organizer = before ? before.organizer_id : event.organizer_id;
  const show = input.show ?? !!before?.show_details;
  const notes = input.notes ?? !!before?.show_notes;
  if (show && !before?.show_details && organizer !== user.id) fail(403, TEXTS.show);
  if (notes && !before?.show_notes && organizer !== user.id) fail(403, TEXTS.notes);
  const moved = before?.room_id !== input.id;
  const id = before?.id ?? newId();
  if (before) {
    if (moved) {
      await run("DELETE FROM room_slots WHERE booking_id=?", id);
      roomChanged(before.room_id);
    }
    await run("UPDATE room_bookings SET room_id=?,show_details=?,show_notes=?,view_id=COALESCE(?,view_id),time_zone=?,updated_at=? WHERE id=?", input.id, show ? 1 : 0, notes ? 1 : 0, event.view_id ?? null, event.time_zone, now, id);
  } else
    await run(
      "INSERT INTO room_bookings(id,room_id,workspace_id,meeting_id,page_id,row_id,view_id,time_zone,organizer_id,show_details,show_notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      id,
      input.id,
      event.workspace_id,
      event.meeting_id ?? null,
      event.page_id ?? null,
      event.row_id ?? null,
      event.view_id ?? null,
      event.time_zone,
      event.organizer_id,
      show ? 1 : 0,
      notes ? 1 : 0,
      now,
      now,
    );
  await syncBooking((await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", id))!, now, { strict: !input.skipTaken });
  // Free at none of the times: that is no booking.
  const slots = await all<{ state: string }>("SELECT state FROM room_slots WHERE booking_id=? AND end_ms>?", id, now);
  if (moved && slots.length && slots.every((s) => s.state === "taken")) throw new RoomError(409, ROOM_TEXTS.taken, "conflict");
  await readSoon(input.id, now);
  roomChanged(input.id);
  return moved;
}

// A meeting's room. `input` undefined: its booking follows the meeting's
// new time – refused where the room is taken then, so the one who moves the
// meeting chooses again.
export async function setMeetingRoom(user: Identity, m: { id: string; workspace_id: string; organizer_id: string | null; time_zone: string }, input: RoomInput | null | undefined, now: number): Promise<boolean> {
  if (input !== undefined) return await setRoom(user, { meeting_id: m.id, workspace_id: m.workspace_id, organizer_id: m.organizer_id, time_zone: m.time_zone }, input, now);
  const booking = await bookingOf({ meeting_id: m.id });
  if (booking) await syncBooking(booking, now, { strict: true });
  return false;
}
// The meeting goes; its booking with it (foreign key).
export async function leaveRoom(meetingId: string) {
  const booking = await bookingOf({ meeting_id: meetingId });
  if (booking) await dropBooking(booking);
}

async function eventRoom(user: Identity, booking: BookingRow | undefined, now: number): Promise<EventRoom | null> {
  const room = booking && (await roomRow(booking.room_id));
  if (!booking || !room) return null;
  const slots = await all<SlotRow>("SELECT * FROM room_slots WHERE booking_id=? AND planned_end>? ORDER BY start_ms LIMIT 1000", booking.id, now);
  const open = slots.find((s) => s.state === "booked" && s.checkin_until !== null && s.checkin_at === null && Number(s.checkin_until) > now && Number(s.start_ms) <= now + 10 * MINUTE);
  return {
    id: room.id,
    name: room.name,
    show: !!booking.show_details,
    notes: !!booking.show_notes,
    mayShow: booking.organizer_id === user.id,
    without: slots.filter((s) => s.state === "taken").slice(0, 5).map((s) => Number(s.occurrence_ms)),
    checkin: open ? { id: open.id, by: Number(open.checkin_until) } : null,
  };
}
export const meetingRoom = async (user: Identity, meetingId: string, now: number) => await eventRoom(user, await bookingOf({ meeting_id: meetingId }), now);
export const meetingRoomName = async (meetingId: string) => (await one<{ name: string }>("SELECT r.name FROM room_bookings b JOIN rooms r ON r.id=b.room_id WHERE b.meeting_id=?", meetingId))?.name ?? null;

const meetingOfRow = async (rowId: string) => (await one<{ id: string }>("SELECT id FROM sched_meetings WHERE row_id=?", rowId))?.id ?? null;
async function mayChange(user: Identity, pageId: string, rowId: string) {
  try {
    await requireRow(user, pageId, rowId, true);
    return true;
  } catch (error) {
    if (error instanceof HttpError) return false;
    throw error;
  }
}
// The room of a calendar's record, for whoever reads the record. A record a
// meeting put into the calendar has the meeting's room, changed there.
export async function recordRoom(user: Identity, input: JsonValue, now = Date.now()): Promise<{ room: EventRoom | null; meetingId: string | null; canBook: boolean }> {
  const q = z.object({ pageId: uuid, rowId: uuid }).parse(input);
  const { page } = await requireRow(user, q.pageId, q.rowId);
  const meetingId = await meetingOfRow(q.rowId);
  const booking = await bookingOf(meetingId ? { meeting_id: meetingId } : { row_id: q.rowId });
  if (booking) await freshen([booking.room_id], now);
  const member = !!(await memberRole(user, page.workspace_id)) && !(await isGuest(user, page.workspace_id));
  const room = await eventRoom(user, booking && (await bookingOf(booking.meeting_id ? { meeting_id: booking.meeting_id } : { row_id: q.rowId })), now);
  // Whoever only reads the record does not check in (check-in.ts).
  if (room?.checkin && !meetingId && !room.mayShow && !(await mayChange(user, q.pageId, q.rowId))) room.checkin = null;
  return { room, meetingId, canBook: member && !meetingId && !(await isEncryptedPage(page)) };
}
const recordInput = z.object({ pageId: uuid, rowId: uuid, viewId: z.string().max(100).nullable().optional(), timeZone: zone, room: roomInput.nullable() });
export async function setRecordRoom(user: Identity, input: JsonValue, now = Date.now()) {
  const b = recordInput.parse(input);
  await transaction(async () => {
    const { page } = await requireRow(user, b.pageId, b.rowId, true);
    await requireMember(user, page.workspace_id);
    if (await isEncryptedPage(page)) fail(409, TEXTS.encrypted);
    if (await meetingOfRow(b.rowId)) fail(409, TEXTS.meeting);
    const event: Event = { page_id: page.id, row_id: b.rowId, view_id: b.viewId ?? null, time_zone: b.timeZone, workspace_id: page.workspace_id, organizer_id: user.id };
    if (b.room) {
      const follows = { meeting_id: null, row_id: b.rowId, view_id: b.viewId ?? null, time_zone: b.timeZone };
      if (!(await eventTimes(follows, now, now + HORIZON_MS)).times.length)
        fail(400, (await eventTimes(follows, 0, now + HORIZON_MS)).times.length ? TEXTS.over : TEXTS.noTime);
    }
    await setRoom(user, event, b.room, now);
  });
  return await recordRoom(user, b, now);
}
