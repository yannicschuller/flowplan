// A room as its display sees it (docs/specs/displays.md §4), the room plan
// (§5) and what people do at the display: book on the spot, check in,
// extend, end early. A display is no person: it acts for the room, and
// nothing of an event reaches it that modules/rooms/privacy.ts does not allow.
import { z } from "zod";
import { all, id as newId, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { mediaServerConfigured } from "@/modules/instance/media-config";
import { meetingCall } from "./meeting-calls";
import { cellText } from "@/modules/shared/cell-text";
import { Temporal, validZone } from "@/modules/shared/date-values";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import type { Locale } from "@/modules/i18n/i18n";
import { joinUrl, stripHtml } from "@/modules/shared/meeting-links";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Field, Row } from "@/modules/shared/types";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { shownDetails } from "./privacy";
import { HOLDS, MINUTE, ROOM_TEXTS, RoomError, checkinBy, equipmentOf, guestQrOf, heldSlots, lockRoom, roomChanged, roomRow, type BookingRow, type RoomRow, type SlotRow } from "./store";
import { readSoon } from "./external-store";
import { freshen, syncBooking } from "./sync";
import { EXTEND_MINUTES, SPONTANEOUS_MINUTES, type Room, type RoomBooking, type RoomPlanEntry, type RoomStatus } from "./types";

// Checking in works this long before the start: when the display already
// shows the coming booking.
export const CHECKIN_EARLY_MS = 10 * MINUTE;
const NEXT_MAX = 8;

const times = (s: SlotRow): SlotRow => ({ ...s, start_ms: Number(s.start_ms), end_ms: Number(s.end_ms), checkin_until: s.checkin_until === null ? null : Number(s.checkin_until) });
// What the room is held for from now on, in order.
async function upcoming(roomId: string, now: number) {
  return (await heldSlots(roomId, now, now + 366 * 86_400_000, now)).map(times);
}
const waiting = (s: SlotRow) => s.checkin_until !== null && s.checkin_at === null;
function endOfDay(now: number, zone: string) {
  return Temporal.Instant.fromEpochMilliseconds(now)
    .toZonedDateTimeISO(validZone(zone) ? zone : "UTC")
    .startOfDay()
    .add({ days: 1 }).epochMilliseconds;
}
type RoomMoment = { status: RoomStatus; until: number | null; current: SlotRow | null; next: SlotRow | null };
function status(held: SlotRow[], now: number, zone: string): RoomMoment {
  const current = held.find((s) => s.start_ms <= now) ?? null;
  const next = held.find((s) => s.start_ms > now) ?? null;
  if (!current) return { status: "free", until: next && next.start_ms < endOfDay(now, zone) ? next.start_ms : null, current, next };
  if (waiting(current)) return { status: "checkin", until: Math.min(current.checkin_until!, current.end_ms), current, next };
  return { status: "busy", until: current.end_ms, current, next };
}

// Where the booking's call is: Flowplan's own, or a link of another service
// in the record – the display does not join that one, it says so.
async function joinOf(b: BookingRow): Promise<RoomBooking["join"]> {
  if (b.meeting_id) {
    const m = await one<{ workspace_id: string; space_id: string | null }>("SELECT workspace_id,space_id FROM sched_meetings WHERE id=?", b.meeting_id);
    if (!m || (await moduleOffIn("calls", m.workspace_id)) || (m.space_id && (await isEncryptedPage({ space_id: m.space_id })))) return null;
    if (!mediaServerConfigured()) return { kind: "flowplan", available: false, reason: "no_media_server" };
    const call = await meetingCall(b.meeting_id);
    if (!call) return { kind: "flowplan", available: false, reason: "not_started" };
    return call.mediaServer ? { kind: "flowplan", available: true } : { kind: "flowplan", available: false, reason: "no_media_server" };
  }
  if (!b.row_id) return null;
  const r = await one<{ cells: string; content: string | null; fields: string; html: string | null }>(
    "SELECT r.cells,r.content,d.fields,o.html FROM rows r JOIN databases d ON d.page_id=r.page_id LEFT JOIN row_documents o ON o.row_id=r.id WHERE r.id=?",
    b.row_id,
  );
  if (!r) return null;
  const cells: Row["cells"] = JSON.parse(r.cells);
  const fields: Field[] = JSON.parse(r.fields);
  const texts = fields.filter((f) => f.type === "url" || f.type === "text").map((f) => cellText(cells[f.id]));
  return joinUrl([...texts, r.content ? stripHtml(r.content) : "", r.html ? stripHtml(r.html) : ""]) ? { kind: "external", available: false } : null;
}

// A meeting somebody sent here (#1518, with its organizer) is not one booked on the spot.
const spontaneousTotal = (room: RoomRow, booking: BookingRow, s: SlotRow, minutes: number) => !booking.display_id || !!booking.organizer_id || s.end_ms - s.start_ms + minutes * MINUTE <= room.spontaneous_max * MINUTE;
async function view(room: RoomRow, s: SlotRow, now: number, next: SlotRow | null, lang: Locale): Promise<RoomBooking> {
  const b = (await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", s.booking_id))!;
  const shown = b && (await shownDetails(b, lang, s));
  const running = s.start_ms <= now;
  return {
    id: s.id,
    start: s.start_ms,
    end: s.end_ms,
    private: !shown,
    ...shown,
    checkin: s.checkin_until === null ? null : { required: true, done: s.checkin_at !== null, by: s.checkin_until },
    join: b ? await joinOf(b) : null,
    // A time of the external calendar is changed there.
    canEnd: running && !b?.external,
    canExtend: running && b && !b.external ? EXTEND_MINUTES.filter((m) => (!next || s.end_ms + m * MINUTE <= next.start_ms) && spontaneousTotal(room, b, s, m)) : [],
  };
}

export async function roomState(roomId: string, now: number, lang: Locale): Promise<Room | null> {
  const room = await roomRow(roomId);
  if (!room) return null;
  await freshen([roomId], now);
  const held = await upcoming(roomId, now);
  const s = status(held, now, room.time_zone);
  const day = endOfDay(now, room.time_zone);
  const later = held.filter((x) => x.start_ms > now && x.start_ms < day).slice(0, NEXT_MAX);
  const maxMinutes = s.current ? 0 : Math.min(room.spontaneous_max, s.next ? Math.floor((s.next.start_ms - now) / MINUTE) : Infinity);
  const next: RoomBooking[] = [];
  for (const slot of later) next.push(await view(room, slot, now, null, lang));
  return {
    id: room.id,
    name: room.name,
    capacity: room.capacity,
    equipment: equipmentOf(room),
    status: s.status,
    statusUntil: s.until,
    current: s.current ? await view(room, s.current, now, s.next, lang) : null,
    next,
    book: { minutes: SPONTANEOUS_MINUTES.filter((m) => m <= maxMinutes), maxMinutes },
    guestQr: guestQrOf(room),
    source: room.source,
  };
}

export async function roomPlan(roomIds: string[], now: number, lang: Locale = "de"): Promise<RoomPlanEntry[]> {
  const ids = [...new Set(roomIds)].slice(0, 100);
  await freshen(ids, now);
  const out: RoomPlanEntry[] = [];
  for (const id of ids) {
    const room = await roomRow(id);
    if (!room) continue;
    const s = status(await upcoming(id, now), now, room.time_zone);
    const booking = s.current && (await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", s.current.booking_id));
    const shown = booking && (await shownDetails(booking, lang, s.current));
    out.push({ id, name: room.name, capacity: room.capacity, status: s.status, statusUntil: s.until, ...(!!shown && { label: shown.title }) });
  }
  return out;
}

// ---- At the display ----

const bookBody = z.object({ minutes: z.number().int() });
const bookingBody = z.object({ booking: z.string().min(1).max(100) });
const extendBody = bookingBody.extend({ minutes: z.number().int() });
type BookingAction = { booking: string; minutes?: number };
const conflict = () => new RoomError(409, ROOM_TEXTS.taken, "conflict");
const notNow = () => new RoomError(409, ROOM_TEXTS.notNow, "not_now");
const notAllowed = () => new RoomError(403, ROOM_TEXTS.notAllowed, "not_allowed");

export type RoomAction = "book" | "checkin" | "extend" | "end";
export async function roomAction(roomId: string, action: RoomAction, body: JsonValue, by: { displayId: string; displayName: string }, now: number): Promise<void> {
  await transaction(async () => {
    await lockRoom(roomId);
    const room = await roomRow(roomId);
    if (!room) throw new HttpError(404, ROOM_TEXTS.notFound);
    // Events that moved since: with the lock held, so what follows is true
    // until the commit.
    for (const b of await all<BookingRow>("SELECT * FROM room_bookings WHERE room_id=? AND stale=1 ORDER BY id LIMIT 200", roomId)) await syncBooking(b, now, { tell: true });
    if (action === "book") {
      const { minutes } = bookBody.parse(body);
      if (!SPONTANEOUS_MINUTES.some((m) => m === minutes)) throw new HttpError(400, "Ungültige Eingabe.");
      if (minutes > room.spontaneous_max) throw notAllowed();
      // To the full minute, as the display shows it.
      const end = Math.floor(now / MINUTE) * MINUTE + minutes * MINUTE;
      if ((await heldSlots(roomId, now, end, now)).length) throw conflict();
      const booking = newId();
      await run("INSERT INTO room_bookings(id,room_id,time_zone,display_id,created_at,updated_at) VALUES(?,?,?,?,?,?)", booking, roomId, room.time_zone, by.displayId, now, now);
      // Whoever books at the door is there.
      await run(
        "INSERT INTO room_slots(id,booking_id,room_id,occurrence_ms,planned_end,start_ms,end_ms,state,checkin_until,checkin_at) VALUES(?,?,?,?,?,?,?,'booked',?,?)",
        newId(),
        booking,
        roomId,
        now,
        end,
        now,
        end,
        checkinBy(room, now, now),
        room.checkin ? now : null,
      );
      await readSoon(roomId, now);
      return roomChanged(roomId);
    }
    const input: BookingAction = (action === "extend" ? extendBody : bookingBody).parse(body);
    const found = await one<SlotRow>(`SELECT * FROM room_slots WHERE id=? AND room_id=? AND end_ms>? AND ${HOLDS}`, input.booking, roomId, now, now);
    // Over, given back or moved meanwhile.
    if (!found) throw notNow();
    const slot = times(found);
    if (action === "checkin") {
      if (slot.start_ms > now + CHECKIN_EARLY_MS) throw notNow();
      if (!waiting(slot)) return;
      await run("UPDATE room_slots SET checkin_at=? WHERE id=?", now, slot.id);
      return roomChanged(roomId);
    }
    if (slot.start_ms > now) throw notNow();
    const booking = (await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", slot.booking_id))!;
    if (booking.external) throw notAllowed();
    if (action === "end") {
      await run("UPDATE room_slots SET state='ended',end_ms=? WHERE id=?", now, slot.id);
      return roomChanged(roomId);
    }
    const minutes = input.minutes!;
    if (!EXTEND_MINUTES.some((m) => m === minutes)) throw new HttpError(400, "Ungültige Eingabe.");
    if (!spontaneousTotal(room, booking, slot, minutes)) throw notAllowed();
    const end = slot.end_ms + minutes * MINUTE;
    if ((await heldSlots(roomId, slot.end_ms, end, now, slot.booking_id)).length) throw conflict();
    // Somebody is in the room: that counts as a check-in.
    await run("UPDATE room_slots SET end_ms=?,checkin_at=? WHERE id=?", end, waiting(slot) ? now : slot.checkin_at, slot.id);
    roomChanged(roomId);
  });
}
