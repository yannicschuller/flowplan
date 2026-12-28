// What a scheduled meeting asks of the booking it was made by (#1655). The
// booking pages (modules/appointments) are built on the meetings, so they
// register it here (modules/appointments/registrations.ts, loaded by
// modules/api/data-steps.ts and modules/api/api.ts). Without it a visitor
// would not be told and a booking would stand without its meeting, so asking
// throws instead.
import type { Identity } from "@/modules/shared/types";
import type { MeetingRow } from "./meeting-read";

// Its event was deleted in the member's calendar (#1666), moved, or made a
// whole day.
export type CalendarQuestion = { found: "deleted" | "moved" | "day"; start: number; end: number; canMove: boolean };
// A team's booking (#1656): who has it, and whom it could be handed to.
export type BookingTeam = { name: string; hosts: { id: string; name: string }[]; others: { id: string; name: string }[] };
// What the visitor told, for a member it is with. `place`: where it takes
// place (as modules/appointments/config.ts has it).
export type BookingInfo = { type: string; place: { kind: "call" | "link" | "phone" | "address"; value: string }; name: string; email: string; timeZone: string; answers: { label: string; value: string }[]; reason: string; id: string; question: CalendarQuestion | null; team?: BookingTeam };

export type MeetingBooking = {
  id: string;
  visitorEmail: string;
  // Everyone it is with: the meeting's organiser and a team's further members.
  hosts: string[];
  // The booking's own mails, to the visitor and to everyone it is with; true
  // when the visitor's went out. `visitor`: they did it themselves.
  tell: (m: MeetingRow, news: "confirmed" | "moved" | "cancelled", by: { visitor: boolean; actor: Identity | null }) => Promise<boolean>;
};
export type MeetingBookings = {
  // Null: not booked, or the visitor's details are gone.
  of: (meetingId: string) => Promise<MeetingBooking | null>;
  info: (user: Identity, meetingId: string) => Promise<BookingInfo | null>;
  // Inside the meeting's transaction: it has another time, one of several
  // members was taken off it, it goes. `reason`: the visitor's.
  moved: (meetingId: string, start: number, end: number, now: number, reason: string) => Promise<void>;
  left: (bookingId: string, userId: string) => Promise<void>;
  cancelled: (meetingId: string, now: number, reason: string) => Promise<void>;
  // Written down before the mails that quote it.
  giveReason: (meetingId: string, reason: string) => Promise<void>;
};
const runtime: typeof globalThis & { flowplanMeetingBookings?: MeetingBookings } = globalThis;

export class MeetingBookingsNotRegisteredError extends Error {
  constructor() {
    super('The bookings of meetings are not registered: import "@/modules/appointments/registrations" (or "@/modules/api/api" or "@/modules/api/data-steps") before a meeting is shown or changed (modules/calls/meeting-bookings.ts).');
    this.name = "MeetingBookingsNotRegisteredError";
  }
}
export function registerMeetingBookings(bookings: MeetingBookings) {
  runtime.flowplanMeetingBookings = bookings;
}
export function meetingBookings(): MeetingBookings {
  if (!runtime.flowplanMeetingBookings) throw new MeetingBookingsNotRegisteredError();
  return runtime.flowplanMeetingBookings;
}
