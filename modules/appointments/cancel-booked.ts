// The command "appointments.cancel" of the API and MCP (#1657): by whoever may
// cancel the booking's meeting.
import { z } from "zod";
import { cancelMeeting } from "@/modules/calls/meetings";
import type { Identity } from "@/modules/shared/types";
import { maySee } from "./follow";
import { fail, requireOwn, uuid } from "./own";
import { bookingById } from "./store";

const cancelInput = z.object({ bookingId: uuid });
// The visitor gets the same e-mail as after a click.
export async function cancelBooked(user: Identity, input: Parameters<typeof cancelInput.parse>[0], now = Date.now()) {
  const { bookingId } = cancelInput.parse(input);
  const b = await bookingById(bookingId);
  if (!b || !(await maySee(user, b))) return fail(404, "Diese Buchung gibt es nicht (mehr).");
  await requireOwn(user, b.workspace_id);
  if (b.state !== "confirmed" || !b.meeting_id || b.ends_at <= now) return fail(409, "Das geht nur bei kommenden Terminen.");
  await cancelMeeting(user, { meetingId: b.meeting_id }, now);
  return { ok: true };
}
