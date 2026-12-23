// Meeting rooms (#1472): the rooms, the times they are held (room_slots) and
// the signal that a room changed. A room is held once at a time: whoever
// writes a slot takes the room's lock first (lockRoom, inside the
// transaction) and looks at what is held then – SQLite has one writer, on
// PostgreSQL the advisory lock makes them take turns.
import { z } from "zod";
import { all, lockFor, one, run } from "@/modules/platform/db";
import { afterTransaction } from "@/modules/platform/db-driver/context";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { HttpError } from "@/modules/platform/http-error";
import type { GuestQr } from "./types";

export type RoomRow = {
  id: string;
  name: string;
  capacity: number;
  equipment: string;
  building: string;
  floor: string;
  position: number;
  all_workspaces: number;
  time_zone: string;
  checkin: number;
  checkin_min: number;
  spontaneous_max: number;
  guest_qr: string;
  source: "flowplan" | "external";
  created_at: number;
  updated_at: number;
};
export type BookingRow = {
  id: string;
  room_id: string;
  workspace_id: string | null;
  meeting_id: string | null;
  page_id: string | null;
  row_id: string | null;
  view_id: string | null;
  time_zone: string;
  display_id: string | null;
  organizer_id: string | null;
  show_details: number;
  // The live notes of the event on the room's display (#1478).
  show_notes: number;
  // The times of the room's external calendar (modules/rooms/external-store.ts).
  external: number;
  stale: number;
  synced_until: number | null;
  created_at: number;
  updated_at: number;
};
export type SlotRow = {
  id: string;
  booking_id: string;
  room_id: string;
  occurrence_ms: number;
  planned_end: number;
  start_ms: number;
  end_ms: number;
  state: "booked" | "taken" | "released" | "ended";
  checkin_until: number | null;
  checkin_at: number | null;
  // From an external calendar, only where the room may show them.
  title: string | null;
  organizer: string | null;
};
export const MINUTE = 60_000;
export const DAY = 86_400_000;

// A refusal with the code a display reads (docs/specs/displays.md §4).
export class RoomError extends HttpError {
  constructor(
    status: number,
    message: string,
    public code: "conflict" | "not_now" | "not_allowed",
  ) {
    super(status, message);
  }
}
export const ROOM_TEXTS = {
  notFound: "Diesen Raum gibt es nicht (mehr).",
  taken: "Der Raum ist zu dieser Zeit schon belegt. Wähle eine andere Zeit oder einen anderen Raum.",
  some: "Der Raum ist zu einigen Zeiten der Serie schon belegt. Buche ihn nur für die freien Termine oder wähle einen anderen Raum.",
  notNow: "Das geht gerade nicht.",
  notAllowed: "Das ist in diesem Raum nicht erlaubt.",
  notHere: "Dieser Raum lässt sich in diesem Arbeitsbereich nicht buchen.",
};

export const roomRow = async (id: string) => await one<RoomRow>("SELECT * FROM rooms WHERE id=?", id);
export const lockRoom = async (id: string) => await lockFor(`room:${id}`);
export function equipmentOf(room: Pick<RoomRow, "equipment">): string[] {
  try {
    const list = JSON.parse(room.equipment);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// What the room's displays offer as QR codes, e.g. the guest Wi-Fi. Only
// for them and the administration: such a code may carry a password.
export function guestQrOf(room: Pick<RoomRow, "guest_qr">): GuestQr[] {
  try {
    const list = JSON.parse(room.guest_qr);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// A slot holds the room while it is booked – and, where a check-in is
// required, until its time to check in has passed without one: that counts
// at once, the round that marks it released comes a little later.
export const HOLDS = "state='booked' AND (checkin_until IS NULL OR checkin_at IS NOT NULL OR checkin_until>?)";
export async function heldSlots(roomId: string, from: number, to: number, now: number, except?: string) {
  return await all<SlotRow>(
    `SELECT * FROM room_slots WHERE room_id=? AND end_ms>? AND start_ms<? AND ${HOLDS} AND booking_id<>? ORDER BY start_ms LIMIT 5000`,
    roomId,
    from,
    to,
    now,
    except ?? "",
  );
}
// The held times in the way of [start, end): touching ones are not.
// `held` sorted by start.
export function overlapping<T extends { start_ms: number; end_ms: number }>(held: readonly T[], start: number, end: number): T[] {
  const out: T[] = [];
  for (const slot of held) {
    if (slot.start_ms >= end) break;
    if (slot.end_ms > start) out.push(slot);
  }
  return out;
}
// When somebody has to have checked in: that long after the start, or after
// the booking was made when that was later.
export const checkinBy = (room: Pick<RoomRow, "checkin" | "checkin_min">, start: number, now: number) => (room.checkin ? Math.max(start, now) + room.checkin_min * MINUTE : null);

// ---- "This room changed" ----

type Listener = (roomId: string) => void;
const holder: typeof globalThis & { flowplanRoomLive?: { listeners: Set<Listener>; bus: boolean } } = globalThis;
const live = (holder.flowplanRoomLive ??= { listeners: new Set(), bus: false });
function tell(roomId: string) {
  for (const listener of live.listeners)
    try {
      listener(roomId);
    } catch (error) {
      console.error("Room listener failed", error);
    }
}
// The displays of a room follow it (modules/displays/events.ts). In cluster
// mode every instance hears of a change wherever it happened.
export function onRoomChange(listener: Listener): () => void {
  if (!live.bus) {
    live.bus = true;
    onBus("rooms", (payload) => {
      const roomId = z.string().safeParse(payload);
      if (roomId.success) tell(roomId.data);
    });
  }
  live.listeners.add(listener);
  return () => {
    live.listeners.delete(listener);
  };
}
// Of these rooms, those open to the workspace (now: an administrator may
// close one any time).
export async function openRooms(roomIds: string[], workspaceId: string | null): Promise<string[]> {
  if (!workspaceId) return [];
  const open: string[] = [];
  for (const id of new Set(roomIds))
    if (await one("SELECT 1 FROM rooms r WHERE r.id=? AND (r.all_workspaces=1 OR EXISTS(SELECT 1 FROM room_workspaces w WHERE w.room_id=r.id AND w.workspace_id=?))", id, workspaceId)) open.push(id);
  return open;
}
export function roomChanged(roomId: string) {
  afterTransaction(() => {
    tell(roomId);
    publish("rooms", roomId);
  });
}

// ---- Bookings ----

export async function dropBooking(booking: Pick<BookingRow, "id" | "room_id">) {
  await run("DELETE FROM room_bookings WHERE id=?", booking.id);
  roomChanged(booking.room_id);
}
