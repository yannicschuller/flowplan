// What the booking pages register with the features below them, which must not
// import them (docs/architecture/modules.md, "What the booking pages
// register"): the booking of a meeting (modules/calls/meeting-bookings.ts) and
// whose bookings start a workflow (modules/workflows/booking-triggers.ts).
// Loaded by modules/api/data-steps.ts and modules/api/api.ts; asking without
// it throws an error that names this file.
import { registerMeetingBookings } from "@/modules/calls/meeting-bookings";
import { run } from "@/modules/platform/db";
import { registerBookingTriggers } from "@/modules/workflows/booking-triggers";
import { questionOf } from "./calendar-events";
import { bookingCancelled, bookingLeft, bookingMoved } from "./events";
import { bookingOutput, followablePages, triggerFits } from "./follow";
import { teamOf } from "./hosts";
import { mailVisitor, tellHost } from "./mails";
import { answersOf, bookingOfMeeting, hostsOf, placeOf } from "./store";

registerMeetingBookings({
  of: async (meetingId) => {
    const b = await bookingOfMeeting(meetingId);
    if (!b) return null;
    const hosts = await hostsOf(b);
    return {
      id: b.id,
      visitorEmail: b.visitor.email,
      hosts,
      tell: async (m, news, by) => {
        const mailed = await mailVisitor(b, m, news, by);
        // Everyone it is with, a team's further members too.
        for (const id of hosts) await tellHost(b, m, id, news, by);
        return mailed;
      },
    };
  },
  info: async (user, meetingId) => {
    const b = await bookingOfMeeting(meetingId);
    if (!b || !(await hostsOf(b)).includes(user.id)) return null;
    // Its event in the member's calendar was deleted or moved there (#1666).
    const question = await questionOf(b.id, user.id);
    const team = await teamOf(b);
    return { type: b.type_name, place: placeOf(b), name: b.visitor.name, email: b.visitor.email, timeZone: b.visitor.time_zone, answers: answersOf(b.visitor).map(({ label, value }) => ({ label, value })), reason: b.visitor.reason, id: b.id, question, ...(team && { team }) };
  },
  moved: bookingMoved,
  left: bookingLeft,
  cancelled: bookingCancelled,
  giveReason: async (meetingId, reason) => {
    await run("UPDATE appt_visitors SET reason=? WHERE booking_id=(SELECT id FROM appt_bookings WHERE meeting_id=?)", reason, meetingId);
  },
});

registerBookingTriggers({ pages: followablePages, fits: triggerFits, output: bookingOutput });
