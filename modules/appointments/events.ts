// What happens to a firm booking (#1655), in one place: made, moved,
// cancelled or given to somebody else of a team (#1656) – by the visitor,
// the member, or because the member left. The
// booking row is written here; listeners get the change inside the same
// transaction, so they queue work rather than do it (no network).
import { run } from "@/modules/platform/db";
import { bookingById, bookingOfMeeting, hostsOf } from "./store";

// hosts: everyone it is with (now); for "handed" gone: who gave it away; for
// "moved" before: when it was.
export type BookingChange = { kind: "made" | "moved" | "cancelled" | "handed"; bookingId: string; hosts: string[]; gone?: string; typeId: string | null; meetingId: string | null; start: number; end: number; before?: { start: number; end: number } };
type Listener = (change: BookingChange) => Promise<void>;
const listeners = ((globalThis as { flowplanBookingListeners?: Set<Listener> }).flowplanBookingListeners ??= new Set());
export function onBookingChange(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
async function tell(change: BookingChange) {
  // Into the calendar the member chose (#1666).
  await (await import("./calendar-events")).bookingChanged(change);
  // To workflows and webhooks (#1657).
  await (await import("./follow")).bookingFollowed(change);
  for (const listener of listeners) await listener(change);
}

export async function bookingMade(bookingId: string, meetingId: string, now: number) {
  await run("UPDATE appt_bookings SET state='confirmed',meeting_id=?,hold_until=NULL,since=? WHERE id=?", meetingId, now, bookingId);
  const b = await bookingOfMeeting(meetingId);
  if (b) await tell({ kind: "made", bookingId, hosts: await hostsOf(b), typeId: b.type_id, meetingId, start: b.starts_at, end: b.ends_at });
}
// Its meeting has another time (modules/calls/meetings.ts updateMeeting).
export async function bookingMoved(meetingId: string, start: number, end: number, now: number, reason: string) {
  const b = await bookingOfMeeting(meetingId);
  if (!b) {
    await run("UPDATE appt_bookings SET starts_at=?,ends_at=? WHERE meeting_id=?", start, end, meetingId);
    return;
  }
  await run("UPDATE appt_bookings SET starts_at=?,ends_at=?,since=?,moves=moves+1 WHERE id=?", start, end, now, b.id);
  // Not over any more: nobody stayed away yet.
  if (end > now) await run("UPDATE appt_bookings SET no_show_at=NULL,no_show_mail_at=NULL WHERE id=?", b.id);
  await run("UPDATE appt_visitors SET reason=? WHERE booking_id=?", reason, b.id);
  await tell({ kind: "moved", bookingId: b.id, hosts: await hostsOf(b), typeId: b.type_id, meetingId, start, end, before: { start: b.starts_at, end: b.ends_at } });
}
// Its meeting goes (cancelMeeting), or the visitor was taken off it.
export async function bookingCancelled(meetingId: string, now: number, reason: string) {
  const b = await bookingOfMeeting(meetingId);
  if (!b) return;
  await run("UPDATE appt_bookings SET state='cancelled',meeting_id=NULL,since=? WHERE id=?", now, b.id);
  await run("UPDATE appt_visitors SET reason=? WHERE booking_id=?", reason, b.id);
  await tell({ kind: "cancelled", bookingId: b.id, hosts: await hostsOf(b), typeId: b.type_id, meetingId, start: b.starts_at, end: b.ends_at });
}
// One of several members was taken off its meeting; the others keep it.
export async function bookingLeft(bookingId: string, userId: string) {
  if ((await run("DELETE FROM appt_booking_hosts WHERE booking_id=? AND user_id=?", bookingId, userId)).changes) await bookingHanded(bookingId, userId);
}
// Somebody else of the team has it now (./hosts.ts); its meeting is the
// same. `since` stays: the visitor's reminders are still due.
export async function bookingHanded(bookingId: string, gone: string) {
  const b = await bookingById(bookingId);
  if (b) await tell({ kind: "handed", bookingId, hosts: await hostsOf(b), gone, typeId: b.type_id, meetingId: b.meeting_id, start: b.starts_at, end: b.ends_at });
}
