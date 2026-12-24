// What the booking pages' interface and the server both name (#1655),
// without the schemas of ./config.ts.
export const WEEKDAYS = ["1", "2", "3", "4", "5", "6", "7"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const QUESTION_KINDS = ["short", "long", "choice", "phone"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
export const PLACE_KINDS = ["call", "link", "phone", "address"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];
// The number a visitor is called at: asked by the page itself.
export const PHONE_QUESTION = "visitor-phone";
export const APPOINTMENT_LIMITS = { types: 30, questions: 10, options: 20, ranges: 8, exceptions: 366, reminders: 4, description: 2000, intro: 1000, answer: 2000, links: 100, linkDays: 365, ownText: 2000, teams: 50, people: 50, websites: 20 } as const;
// "Did not show up" can be undone this long before its e-mail goes out.
export const NO_SHOW_UNDO_MINUTES = 10;

// The person's connected calendars in their settings (#1666,
// ./calendars.ts). `reads`, `enters`: what the account allows; `ended`: it
// has to be connected again; `synced`: database views use it, too.
export type AppointmentCalendars = {
  // Calendar connections are switched off on this instance.
  off: boolean;
  providers: ("google" | "microsoft" | "caldav")[];
  accounts: { id: string; provider: "google" | "microsoft" | "caldav"; account: string; reads: boolean; enters: boolean; ended: boolean; synced: boolean }[];
  calendars: { connection: string; calendar: string; name: string; busy: boolean; target: boolean; failing: boolean; closed: boolean }[];
};
export type { CalendarQuestion } from "@/modules/calls/meeting-bookings";

// A link for a single booking (#1667, ./one-time.ts). `held`: somebody has a
// time and has not confirmed it yet; `over`: its end passed unused.
export type OneTimeLink = { id: string; typeId: string; note: string; expires: number; state: "open" | "held" | "used" | "over" };
// Per appointment type and month ("2031-01") of the appointment.
export type BookingNumbers = { typeId: string | null; type: string; month: string; bookings: number; cancellations: number; moves: number; noShows: number };
// What a visitor sees once the appointment is firm: a text or an address to
// go on to.
export type AfterBooking = { text: string } | { url: string } | null;

// What happened to a firm booking (./events.ts).
// hosts: everyone it is with (now); for "handed" gone: who gave it away; for
// "moved" before: when it was.
export type BookingChange = { kind: "made" | "moved" | "cancelled" | "handed"; bookingId: string; hosts: string[]; gone?: string; typeId: string | null; meetingId: string | null; start: number; end: number; before?: { start: number; end: number } };
