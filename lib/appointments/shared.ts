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
export const APPOINTMENT_LIMITS = { types: 30, questions: 10, options: 20, ranges: 8, exceptions: 366, reminders: 4, description: 2000, intro: 1000, answer: 2000 } as const;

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
// Its event was deleted in the calendar, moved, or made a whole day.
export type CalendarQuestion = { found: "deleted" | "moved" | "day"; start: number; end: number; canMove: boolean };
