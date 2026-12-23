// The settings of an appointment type (#1655): length, availability per
// weekday with exceptions for single days, buffers, notice, how far ahead
// and how many a day, the place, questions, reminders. Stored as JSON
// (appt_types.config), read leniently: a missing setting has its default,
// so a later version adds one without a migration. Pure – the server, the
// settings and the tests share it.
import { z } from "zod";
import { PAGE_TAG_COLORS } from "../page-properties";
import { validZone } from "../date-values";

export const APPOINTMENT_LIMITS = { types: 30, questions: 10, options: 20, ranges: 8, exceptions: 366, reminders: 4, description: 2000, intro: 1000, answer: 2000 } as const;
export const HOLD_MS = 15 * 60_000;
// Visitors' details are forgotten this long after the appointment (or
// after it was cancelled), as invited addresses of meetings are.
export const KEEP_VISITORS_MS = 30 * 86_400_000;

// The addresses /book/<page> and /book/<page>/<type>: small letters, digits
// and single hyphens.
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// /book/m/… is a visitor's own link; the others are kept free for later.
const RESERVED = new Set(["book", "team", "link", "embed", "api", "new"]);
export const validPageSlug = (s: string) => s.length >= 3 && s.length <= 60 && SLUG.test(s) && !RESERVED.has(s);
export const validTypeSlug = (s: string) => s.length >= 1 && s.length <= 60 && SLUG.test(s);
export const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replace(/^-+|-+$/g, "");

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export type TimeRange = [string, string];
// "09:00"–"17:00"; the end may be "24:00".
const range = z.tuple([z.string().regex(TIME), z.string().refine((s) => TIME.test(s) || s === "24:00")]).refine(([a, b]) => a < b, "Das Ende einer Zeit muss nach ihrem Beginn liegen.");
const ranges = z
  .array(range)
  .max(APPOINTMENT_LIMITS.ranges)
  .transform((list) => [...list].sort((a, b) => a[0].localeCompare(b[0])))
  .refine((list) => list.every((r, i) => !i || list[i - 1][1] <= r[0]), "Die Zeiten eines Tages überschneiden sich.");
export const WEEKDAYS = ["1", "2", "3", "4", "5", "6", "7"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const QUESTION_KINDS = ["short", "long", "choice", "phone"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
const question = z
  .object({
    id: z.string().regex(/^[\w-]{1,40}$/),
    label: z.string().trim().min(1).max(200),
    kind: z.enum(QUESTION_KINDS),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(200)).max(APPOINTMENT_LIMITS.options).default([]),
  })
  .refine((q) => q.kind !== "choice" || q.options.length > 0, "Eine Auswahl braucht mindestens eine Antwort.");
export type Question = z.infer<typeof question>;

// Where it takes place. `value`: the link, the number or the address –
// visitors get it once the appointment is firm, the page only says which
// kind it is. A phone place without a number: the member calls, and the
// page asks for the visitor's number.
export const PLACE_KINDS = ["call", "link", "phone", "address"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];
const place = z
  .object({ kind: z.enum(PLACE_KINDS), value: z.string().trim().max(500).default("") })
  .refine((p) => p.kind !== "link" || /^https?:\/\/[^\s<>"]+$/i.test(p.value), "Der Link muss mit https:// beginnen.")
  .refine((p) => p.kind !== "address" || p.value.length > 0, "Trag die Adresse ein.")
  .refine((p) => p.kind !== "phone" || !p.value || validPhone(p.value), "Die Telefonnummer ist ungültig.");
export type Place = z.infer<typeof place>;
export const validPhone = (s: string) => /^\+?[\d\s()./-]{4,40}$/.test(s) && s.replace(/\D/g, "").length >= 4;

const day = z.string().regex(DATE).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d));
const shape = {
  description: z.string().trim().max(APPOINTMENT_LIMITS.description),
  color: z.enum(PAGE_TAG_COLORS),
  duration: z.number().int().min(5).max(720),
  timeZone: z.string().max(100).refine(validZone, "Ungültige Zeitzone."),
  weekly: z.partialRecord(z.enum(WEEKDAYS), ranges),
  // Single days that differ: without a range nothing is free.
  exceptions: z.array(z.object({ date: day, ranges })).max(APPOINTMENT_LIMITS.exceptions),
  bufferBefore: z.number().int().min(0).max(240),
  bufferAfter: z.number().int().min(0).max(240),
  // Minutes before the start, days ahead, bookings a day (0: no limit).
  notice: z.number().int().min(0).max(60 * 24 * 60),
  horizon: z.number().int().min(1).max(365),
  perDay: z.number().int().min(0).max(100),
  place,
  roomId: z.uuid().nullable(),
  questions: z.array(question).max(APPOINTMENT_LIMITS.questions).refine((list) => new Set(list.map((q) => q.id)).size === list.length),
  // Firm only after the click in the e-mail.
  confirm: z.boolean(),
  // Minutes before the start.
  reminders: z.array(z.number().int().min(5).max(30 * 24 * 60)).max(APPOINTMENT_LIMITS.reminders).transform((l) => [...new Set(l)].sort((a, b) => b - a)),
};
const workday: TimeRange[] = [["09:00", "17:00"]];
const DEFAULTS = {
  description: "",
  color: "blue",
  duration: 30,
  timeZone: "UTC",
  weekly: { "1": workday, "2": workday, "3": workday, "4": workday, "5": workday },
  exceptions: [],
  bufferBefore: 0,
  bufferAfter: 0,
  notice: 24 * 60,
  horizon: 60,
  perDay: 0,
  place: { kind: "phone", value: "" },
  roomId: null,
  questions: [],
  confirm: true,
  reminders: [24 * 60, 60],
} as const;
export const configInput = z.object(shape).partial();
export type TypeConfig = { [K in keyof typeof shape]: z.output<(typeof shape)[K]> };
export const defaultConfig = (timeZone = "UTC"): TypeConfig => ({ ...structuredClone(DEFAULTS), timeZone }) as unknown as TypeConfig;

// What is stored, with a default for whatever is missing or no longer valid.
export function readConfig(raw: unknown): TypeConfig {
  let stored: Record<string, unknown> = {};
  try {
    stored = (typeof raw === "string" ? JSON.parse(raw) : raw) ?? {};
  } catch {}
  const out = defaultConfig() as unknown as Record<string, unknown>;
  for (const [key, schema] of Object.entries(shape)) {
    if (stored[key] === undefined) continue;
    const parsed = schema.safeParse(stored[key]);
    if (parsed.success) out[key] = parsed.data;
  }
  return out as unknown as TypeConfig;
}

// ---- What visitors answer ----

export type Answer = { id: string; label: string; value: string };
// The number a visitor is called at: asked by the page itself.
export const PHONE_QUESTION = "visitor-phone";
export const asksPhone = (c: Pick<TypeConfig, "place">) => c.place.kind === "phone" && !c.place.value;
export const ANSWER_TEXTS = {
  required: "Beantworte bitte alle Pflichtfragen.",
  phone: "Gib bitte eine gültige Telefonnummer ein.",
  choice: "Wähle bitte eine der Antworten.",
};
// The answers as they are kept (question text with them, so a changed type
// changes no booking), or the first thing that is wrong.
export function readAnswers(c: TypeConfig, given: Record<string, unknown>): { answers: Answer[] } | { error: string } {
  const answers: Answer[] = [];
  const text = (id: string) => (typeof given[id] === "string" ? (given[id] as string).replace(/\r\n?/g, "\n").trim().slice(0, APPOINTMENT_LIMITS.answer) : "");
  if (asksPhone(c)) {
    const value = text(PHONE_QUESTION);
    if (!validPhone(value)) return { error: ANSWER_TEXTS.phone };
    answers.push({ id: PHONE_QUESTION, label: "", value });
  }
  for (const q of c.questions) {
    const value = text(q.id);
    if (!value) {
      if (q.required) return { error: ANSWER_TEXTS.required };
      continue;
    }
    if (q.kind === "phone" && !validPhone(value)) return { error: ANSWER_TEXTS.phone };
    if (q.kind === "choice" && !q.options.includes(value)) return { error: ANSWER_TEXTS.choice };
    answers.push({ id: q.id, label: q.label, value: q.kind === "short" ? value.replace(/\s+/g, " ").slice(0, 300) : value });
  }
  return { answers };
}
