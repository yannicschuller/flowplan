// Settings → Instance → Rooms (#1472): administrators create, change, order
// and delete the instance's meeting rooms. Browser sessions only, as the
// rest of the administration.
import { z } from "zod";
import { all, audit, id as newId, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import { validZone } from "@/modules/shared/date-values";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Identity } from "@/modules/shared/types";
import { qrFits } from "@/modules/shared/qr";
import { calendarStatus, closeCalendar } from "./external-store";
import { tellOrganizer } from "./notify";
import { ROOM_TEXTS, equipmentOf, guestQrOf, lockRoom, roomChanged, roomRow, MINUTE, type BookingRow, type RoomRow } from "./store";
import { EQUIPMENT, type AdminRoom } from "./types";

const uuid = z.uuid();
const MAX_ROOMS = 500;
const fields = z.object({
  name: z.string().trim().min(1).max(80),
  capacity: z.number().int().min(1).max(10_000),
  // Known values and the administrators' own words (docs/specs/displays.md: open).
  equipment: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  building: z.string().trim().max(80).default(""),
  floor: z.string().trim().max(80).default(""),
  allWorkspaces: z.boolean().default(true),
  workspaces: z.array(uuid).max(1000).default([]),
  timeZone: z.string().max(100).refine(validZone),
  checkin: z.boolean().default(false),
  checkinMin: z.number().int().min(5).max(60).default(10),
  // 0: not from the display.
  spontaneousMax: z.number().int().min(0).max(240).default(60),
  // QR codes on the room's displays, e.g. the guest Wi-Fi.
  guestQr: z.array(z.object({ title: z.string().trim().min(1).max(80), text: z.string().trim().max(200).default(""), qr: z.string().trim().min(1).refine(qrFits) })).max(6).default([]),
});
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), room: fields }),
  z.object({ action: z.literal("update"), id: uuid, room: fields }),
  z.object({ action: z.literal("delete"), id: uuid }),
  z.object({ action: z.literal("order"), ids: z.array(uuid).max(MAX_ROOMS) }),
]);

export function requireRoomAdmin(user: Identity) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  requireAdmin(user);
}
export async function adminRooms(user: Identity, now = Date.now()): Promise<{ rooms: AdminRoom[]; workspaces: { id: string; name: string }[]; equipment: readonly string[] }> {
  requireRoomAdmin(user);
  const links = await all<{ room_id: string; workspace_id: string }>("SELECT room_id,workspace_id FROM room_workspaces");
  const counts = new Map(
    (await all<{ room_id: string; n: number }>("SELECT s.room_id,COUNT(DISTINCT s.booking_id) n FROM room_slots s JOIN room_bookings b ON b.id=s.booking_id WHERE b.external=0 AND s.state='booked' AND s.end_ms>? GROUP BY s.room_id", now)).map((c) => [c.room_id, Number(c.n)]),
  );
  const calendars = await calendarStatus(now);
  return {
    rooms: (await all<RoomRow>("SELECT * FROM rooms ORDER BY position,lower(name),id")).map((r) => ({
      id: r.id,
      name: r.name,
      capacity: r.capacity,
      equipment: equipmentOf(r),
      building: r.building,
      floor: r.floor,
      allWorkspaces: !!r.all_workspaces,
      workspaces: links.filter((l) => l.room_id === r.id).map((l) => l.workspace_id),
      timeZone: r.time_zone,
      checkin: !!r.checkin,
      checkinMin: r.checkin_min,
      spontaneousMax: r.spontaneous_max,
      guestQr: guestQrOf(r).map(({ title, text, qr }) => ({ title, text, qr })),
      source: r.source,
      calendar: calendars.get(r.id) ?? null,
      upcoming: counts.get(r.id) ?? 0,
    })),
    workspaces: await all<{ id: string; name: string }>("SELECT id,name FROM workspaces ORDER BY lower(name),id LIMIT 2000"),
    equipment: EQUIPMENT,
  };
}

export async function changeRooms(user: Identity, body: JsonValue, now = Date.now()) {
  requireRoomAdmin(user);
  const b = input.parse(body);
  await transaction(async () => {
    if (b.action === "order") {
      let position = 0;
      for (const id of b.ids) await run("UPDATE rooms SET position=? WHERE id=?", position++, id);
      return;
    }
    if (b.action === "delete") {
      await lockRoom(b.id);
      const room = await roomRow(b.id);
      if (!room) throw new HttpError(404, ROOM_TEXTS.notFound);
      for (const booking of await all<BookingRow>("SELECT * FROM room_bookings WHERE room_id=? AND organizer_id IS NOT NULL", b.id)) {
        const next = await one<{ start_ms: number; end_ms: number }>("SELECT start_ms,end_ms FROM room_slots WHERE booking_id=? AND state='booked' AND end_ms>? ORDER BY start_ms LIMIT 1", booking.id, now);
        if (next) await tellOrganizer(booking, room, "removed", { start: Number(next.start_ms), end: Number(next.end_ms) });
      }
      await closeCalendar(b.id, now);
      await run("DELETE FROM rooms WHERE id=?", b.id);
      // Its displays (displays.room_id, no foreign key) show no room from now on.
      roomChanged(b.id);
      await audit(user.id, "admin.room.delete", b.id, room.name);
      return;
    }
    const r = b.room;
    const id = b.action === "create" ? newId() : b.id;
    const values = [r.name, r.capacity, JSON.stringify([...new Set(r.equipment)]), r.building, r.floor, r.allWorkspaces ? 1 : 0, r.timeZone, r.checkin ? 1 : 0, r.checkinMin, r.spontaneousMax, JSON.stringify(r.guestQr.map((g) => ({ id: newId(), ...g }))), now];
    if (b.action === "create") {
      const n = await one<{ n: number; last: number | null }>("SELECT COUNT(*) n,MAX(position) last FROM rooms");
      if (Number(n?.n) >= MAX_ROOMS) throw new HttpError(409, "Höchstens 500 Räume.");
      await run(
        "INSERT INTO rooms(id,name,capacity,equipment,building,floor,all_workspaces,time_zone,checkin,checkin_min,spontaneous_max,guest_qr,updated_at,created_at,position) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        ...values,
        now,
        Number(n?.last ?? -1) + 1,
      );
    } else {
      await lockRoom(id);
      const before = await roomRow(id);
      if (!before) throw new HttpError(404, ROOM_TEXTS.notFound);
      await run("UPDATE rooms SET name=?,capacity=?,equipment=?,building=?,floor=?,all_workspaces=?,time_zone=?,checkin=?,checkin_min=?,spontaneous_max=?,guest_qr=?,updated_at=? WHERE id=?", ...values, id);
      // The new rule holds for what has not begun; a running booking keeps its own.
      if (!!before.checkin !== r.checkin || before.checkin_min !== r.checkinMin)
        await run("UPDATE room_slots SET checkin_until=CASE WHEN ?=1 THEN start_ms+? ELSE NULL END WHERE room_id=? AND start_ms>?", r.checkin ? 1 : 0, r.checkinMin * MINUTE, id, now);
      // Whole days and times without a zone of the external calendar move.
      if (before.time_zone !== r.timeZone) await run("UPDATE room_calendars SET ctag='',next_at=0 WHERE room_id=?", id);
      await run("DELETE FROM room_workspaces WHERE room_id=?", id);
    }
    if (!r.allWorkspaces)
      for (const wid of new Set(r.workspaces))
        await run("INSERT INTO room_workspaces(room_id,workspace_id) SELECT ?,id FROM workspaces WHERE id=?", id, wid);
    await audit(user.id, `admin.room.${b.action}`, id, r.name);
    roomChanged(id);
  });
  return await adminRooms(user, now);
}
