// The appointments' round (#1655), with the meetings' reminders on the
// cluster's leader (modules/api/notification-hooks.ts): the reminder mails to
// visitors, those afterwards (./afterwards.ts), visitors still to be entered
// in a database (./entries.ts), times held that nobody confirmed, and what is forgotten – a
// visitor's name, address, answers and reason 30 days after the appointment
// (or after it was cancelled). The booking itself stays, without them.
import { all, run, transaction } from "@/modules/platform/db";
import { meetingRow } from "@/modules/calls/meetings";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { mailsAfterwards } from "./afterwards";
import { KEEP_VISITORS_MS } from "./config";
import { enterVisitors } from "./entries";
import { mailReminder } from "./mails";
import { bookingById, remindersOf, type BookingRow } from "./store";

const MINUTE = 60_000;
// Sent late (the server was down) up to half its lead: a reminder "a day
// before" still helps twelve hours before, one "an hour before" does not
// after the start.
const lateness = (minutes: number) => Math.max(5, minutes / 2) * MINUTE;

export async function appointmentsRound(now = Date.now()) {
  let sent = 0;
  const rows = await all<BookingRow>("SELECT b.* FROM appt_bookings b LEFT JOIN users u ON u.id=b.host_id WHERE COALESCE(u.disabled,0)=0 AND b.state='confirmed' AND b.starts_at>? AND b.starts_at<=? AND b.reminders<>'[]' ORDER BY b.starts_at LIMIT 5000", now, now + 30 * 86_400_000 + MINUTE);
  for (const row of rows) {
    const start = Number(row.starts_at);
    const due = remindersOf(row).filter((minutes) => {
      const at = start - minutes * MINUTE;
      return at <= now && at > Number(row.since) && now - at <= lateness(minutes);
    });
    if (!due.length || (await moduleOffIn("appointments", row.workspace_id))) continue;
    try {
      await transaction(async () => {
        let fresh = 0;
        for (const minutes of due) fresh += (await run("INSERT INTO appt_reminders(booking_id,start_ms,minutes) VALUES(?,?,?) ON CONFLICT DO NOTHING", row.id, start, minutes)).changes;
        // Several due at once (after an outage): one mail.
        const b = fresh ? await bookingById(row.id) : null;
        if (!b || b.state !== "confirmed" || b.starts_at !== start) return;
        await mailReminder(b, b.meeting_id ? ((await meetingRow(b.meeting_id)) ?? null) : null);
        sent++;
      });
    } catch (error) {
      console.error("Appointment reminder failed", error);
    }
  }
  sent += await mailsAfterwards(now);
  await enterVisitors(now);
  // Kept a day, so the link can still say that the time is up.
  await run("DELETE FROM appt_bookings WHERE state='held' AND hold_until<?", now - 86_400_000);
  await run("DELETE FROM appt_reminders WHERE start_ms<?", now);
  // A one-time link past its end stays listed as long as a booking's visitor.
  await run("DELETE FROM appt_links WHERE expires_at<?", now - KEEP_VISITORS_MS);
  await forgetVisitors(now);
  return sent;
}

export async function forgetVisitors(now = Date.now()) {
  const before = now - KEEP_VISITORS_MS;
  const rows = await all<BookingRow & { name: string }>(
    "SELECT b.*,v.name FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE (b.state='confirmed' AND b.ends_at<?) OR (b.state='cancelled' AND b.since<?) LIMIT 500",
    before,
    before,
  );
  for (const b of rows) await transaction(async () => await forgetVisitor(b, b.name));
  // The inbox names visitors too.
  if (rows.length) await run("DELETE FROM notifications WHERE subtype IN ('booking_new','booking_moved','booking_cancelled','booking_handed','booking_passed','booking_ask','booking_entry') AND created_at<?", new Date(before).toISOString().slice(0, 19).replace("T", " "));
  return rows.length;
}
// Also in the meeting made from the booking: its title, the invited address.
export async function forgetVisitor(b: Pick<BookingRow, "id" | "meeting_id" | "type_name">, name: string) {
  if (b.meeting_id) {
    await run("UPDATE sched_meetings SET title=? WHERE id=? AND title=?", b.type_name, b.meeting_id, meetingTitle(b.type_name, name));
    await run("DELETE FROM sched_attendees WHERE meeting_id=? AND user_id IS NULL AND email=(SELECT email FROM appt_visitors WHERE booking_id=?)", b.meeting_id, b.id);
    await run("DELETE FROM notifications WHERE link=?", `#meeting/${b.meeting_id}`);
  }
  await run("DELETE FROM appt_visitors WHERE booking_id=?", b.id);
}
export const meetingTitle = (type: string, visitor: string) => `${type}: ${visitor}`.slice(0, 200);
