// The rooms' round, with the meetings' reminders on the cluster's leader
// (modules/notifications/page-reminders.ts, every 20 s; never on a read-only instance):
//   - bookings whose event changed follow it, series a year ahead;
//   - rooms nobody checked in to are released, the organizer is told;
//   - displays hear when a booking begins or ends;
//   - times long past and bookings of records gone for good are deleted.
import { all, one, run } from "@/modules/platform/db";
import { DAY, roomChanged } from "./store";
import { HORIZON_MS, releaseDue, syncStale } from "./sync";

const KEEP_MS = 2 * DAY;
const memory: typeof globalThis & { flowplanRoomRound?: { at: number; tidied: number } } = globalThis;

export async function roomsRound(now = Date.now()) {
  if (!(await one("SELECT 1 FROM rooms LIMIT 1"))) return 0;
  const state = (memory.flowplanRoomRound ??= { at: now - 60_000, tidied: 0 });
  // Series whose times were last worked out a week ago.
  await run("UPDATE room_bookings SET stale=1 WHERE stale=0 AND synced_until<?", now + HORIZON_MS - 7 * DAY);
  await syncStale((await all<{ id: string }>("SELECT id FROM room_bookings WHERE stale=1 ORDER BY id LIMIT 200")).map((b) => b.id), now);
  const released = await releaseDue(now);
  for (const { room_id } of await all<{ room_id: string }>(
    "SELECT DISTINCT room_id FROM room_slots WHERE state='booked' AND ((start_ms>? AND start_ms<=?) OR (end_ms>? AND end_ms<=?))",
    state.at,
    now,
    state.at,
    now,
  ))
    roomChanged(room_id);
  state.at = now;
  if (now - state.tidied > 3_600_000) {
    state.tidied = now;
    await run("DELETE FROM room_slots WHERE end_ms<?", now - KEEP_MS);
    await run("DELETE FROM room_bookings WHERE display_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM room_slots s WHERE s.booking_id=room_bookings.id)");
    await run(
      "DELETE FROM room_bookings WHERE row_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM rows r WHERE r.id=room_bookings.row_id) AND NOT EXISTS(SELECT 1 FROM row_trash t WHERE t.id=room_bookings.row_id)",
    );
  }
  return released;
}
