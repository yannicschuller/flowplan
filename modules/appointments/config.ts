// The settings of an appointment type (#1655): length, availability per
// weekday with exceptions for single days, buffers, notice, how far ahead
// and how many a day, the place, questions, reminders. Stored as JSON
// (appt_types.config), read leniently: a missing setting has its default,
// so a later version adds one without a migration. Pure – the server, the
// settings and the tests share it.
import { z } from "zod";
import { PAGE_TAG_COLORS } from "@/modules/shared/page-properties";
import { validZone } from "@/modules/shared/date-values";
import type { JsonMembers } from "@/modules/shared/json-value";
import { COUNTRY_CODES, regionsOf } from "./holidays";
import { onwardUrl } from "./links";
import { APPOINTMENT_LIMITS, PHONE_QUESTION, PLACE_KINDS, QUESTION_KINDS, WEEKDAYS } from "./shared";
export * from "./shared";
export * from "./slugs";

export const HOLD_MS = 15 * 60_000;
// Visitors' details are forgotten this long after the appointment (or
// after it was cancelled), as invited addresses of meetings are.
export const KEEP_VISITORS_MS = 30 * 86_400_000;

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
const place = z
  .object({ kind: z.enum(PLACE_KINDS), value: z.string().trim().max(500).default("") })
  .refine((p) => p.kind !== "link" || /^https?:\/\/[^\s<>"]+$/i.test(p.value), "Der Link muss mit https:// beginnen.")
  .refine((p) => p.kind !== "address" || p.value.length > 0, "Trag die Adresse ein.")
  .refine((p) => p.kind !== "phone" || !p.value || validPhone(p.value), "Die Telefonnummer ist ungültig.");
export type Place = z.infer<typeof place>;
export const validPhone = (s: string) => /^\+?[\d\s()./-]{4,40}$/.test(s) && s.replace(/\D/g, "").length >= 4;

const day = z.string().regex(DATE).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d));
// Public holidays of a country and region are blocked (./holidays.ts), but
// for the days in `open`.
const holidays = z
  .object({ country: z.enum(COUNTRY_CODES), region: z.string().max(10).nullable().default(null), open: z.array(day).max(200).default([]).transform((l) => [...new Set(l)].sort()) })
  .refine((h) => h.region === null || Object.hasOwn(regionsOf(h.country), h.region));
// Once the appointment is firm (#1667): a text with links or an address to
// go on to. The address comes from here only, never from a request.
const after = z
  .object({ kind: z.enum(["none", "text", "redirect"]), text: z.string().trim().max(APPOINTMENT_LIMITS.ownText).default(""), url: z.string().trim().max(2000).default("") })
  .refine((a) => a.kind !== "redirect" || onwardUrl(a.url) !== null, "Die Adresse zum Weiterleiten muss mit https:// beginnen.");
const ownMail = { on: z.boolean(), text: z.string().trim().max(APPOINTMENT_LIMITS.ownText).default("") };
const settings = {
  description: z.string().trim().max(APPOINTMENT_LIMITS.description),
  color: z.enum(PAGE_TAG_COLORS),
  duration: z.number().int().min(5).max(720),
  timeZone: z.string().max(100).refine(validZone, "Ungültige Zeitzone."),
  weekly: z.partialRecord(z.enum(WEEKDAYS), ranges),
  // Single days that differ: without a range nothing is free.
  exceptions: z.array(z.object({ date: day, ranges })).max(APPOINTMENT_LIMITS.exceptions),
  holidays: holidays.nullable(),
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
  after,
  // E-mails afterwards (./afterwards.ts), off unless wanted; `minutes` after
  // the end, well before the visitor's details are forgotten.
  thanksMail: z.object({ ...ownMail, minutes: z.number().int().min(0).max(14 * 24 * 60).default(24 * 60) }),
  noShowMail: z.object(ownMail),
  // The database the visitor is entered in (#1657, ./entries.ts); null: none.
  contact: z.object({ pageId: z.uuid() }).nullable(),
};
export const configInput = z.object(settings).partial();
export type TypeConfig = { [K in keyof typeof settings]: z.output<(typeof settings)[K]> };
const workday = (): TimeRange[] => [["09:00", "17:00"]];
export const defaultConfig = (timeZone = "UTC"): TypeConfig => ({
  description: "",
  color: "blue",
  duration: 30,
  timeZone,
  weekly: { "1": workday(), "2": workday(), "3": workday(), "4": workday(), "5": workday() },
  exceptions: [],
  holidays: null,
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
  after: { kind: "none", text: "", url: "" },
  thanksMail: { on: false, text: "", minutes: 24 * 60 },
  noShowMail: { on: false, text: "" },
  contact: null,
});

// What is stored, with a default for whatever is missing or no longer valid.
const storedText = z.string();
type Stored = Parameters<typeof storedText.safeParse>[0];
function storedSettings(raw: Stored) {
  const text = storedText.safeParse(raw);
  try {
    const value: Stored = text.success ? JSON.parse(text.data) : raw;
    return z.util.isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
export function readConfig(raw: Stored): TypeConfig {
  const stored = storedSettings(raw);
  const out = defaultConfig();
  // Each on its own: one that is not valid leaves the others as they are.
  for (const key of configInput.keyof().options) if (stored?.[key] !== undefined) Object.assign(out, configInput.safeParse({ [key]: stored[key] }).data);
  return out;
}

// ---- What visitors answer ----

export type Answer = { id: string; label: string; value: string };
export const asksPhone = (c: Pick<TypeConfig, "place">) => c.place.kind === "phone" && !c.place.value;
export const ANSWER_TEXTS = {
  required: "Beantworte bitte alle Pflichtfragen.",
  phone: "Gib bitte eine gültige Telefonnummer ein.",
  choice: "Wähle bitte eine der Antworten.",
};
// The answers as they are kept (question text with them, so a changed type
// changes no booking), or the first thing that is wrong.
export function readAnswers(c: TypeConfig, given: JsonMembers): { answers: Answer[] } | { error: string } {
  const answers: Answer[] = [];
  const text = (id: string) => (storedText.safeParse(given[id]).data ?? "").replace(/\r\n?/g, "\n").trim().slice(0, APPOINTMENT_LIMITS.answer);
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
