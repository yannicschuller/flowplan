import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { one } from "@/modules/platform/db";
import { requireRow } from "@/modules/record-access/require-row";
import { requireMeeting } from "@/modules/calls/meetings";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Identity } from "@/modules/shared/types";
import { roomAction } from "@/modules/rooms/state";
import type { BookingRow, SlotRow } from "@/modules/rooms/store";

// Checking in without a display: at a meeting whoever takes part, at a record
// the organizer and whoever may change it. The meeting page and the record
// offer it.
export async function checkIn(user: Identity, input: JsonValue, now = Date.now()) {
  const { id } = z.object({ id: z.uuid() }).parse(input);
  const slot = await one<SlotRow>("SELECT * FROM room_slots WHERE id=?", id);
  const booking = slot && (await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", slot.booking_id));
  if (!slot || !booking) throw new HttpError(404, "Nicht gefunden.");
  if (booking.meeting_id) await requireMeeting(user, booking.meeting_id);
  else if (booking.row_id && booking.page_id) await requireRow(user, booking.page_id, booking.row_id, booking.organizer_id !== user.id);
  else throw new HttpError(404, "Nicht gefunden.");
  await roomAction(booking.room_id, "checkin", { booking: id }, { displayId: "", displayName: "" }, now);
  return { ok: true };
}
