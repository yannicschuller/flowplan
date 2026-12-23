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
