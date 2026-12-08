import { z } from "zod";

// "Uhrzeit" (#986, Settings → Appearance → Language and appearance): times
// of day in 24 or 12 hours, per person on all devices.
//   auto – the device's setting where Flowplan learns it: the iPhone, iPad
//          and Android app tells the page (window.FlowplanApp.hours24,
//          flowplan-app's bridge; again with the event "flowplan:clock"
//          when the app returns to the foreground), the desktop app may do
//          the same (window.FlowplanDesktop.hours24). Otherwise what the
//          page's language uses ("en" reads 12 hours, as in the US).
//   24   – always 24 hours ("21:05"), in every language.
//   12   – always 12 hours ("9:05 PM"), in every language.
// Stored on the server (users.clock: NULL = auto), delivered with the
// bootstrap. Database date properties keep their own per-property time
// format (#327, Field.timeFormat): an explicit choice for that property.
// Texts the server writes (e-mails, digests, push notifications) follow the
// language.
//
// Pure: the setting and the Intl options; the browser's state is in
// lib/clock.ts.
export const CLOCK_PREFS = ["auto", "24", "12"] as const;
export type ClockPref = (typeof CLOCK_PREFS)[number];
export const DEFAULT_CLOCK: ClockPref = "auto";
export const clockPrefSchema = z.enum(CLOCK_PREFS);
// 24 or 12 hours, or null: what the language uses.
export type ClockHours = 24 | 12 | null;

// What a stored value means: anything unknown is automatic.
export function clockPrefOf(value: unknown): ClockPref {
  return value === "24" || value === "12" ? value : DEFAULT_CLOCK;
}

// The clock that applies: the person's choice, or – automatic – the
// device's (true: 24 hours), else the language's.
export function clockHours(pref: ClockPref, device24?: boolean | null): ClockHours {
  if (pref === "24") return 24;
  if (pref === "12") return 12;
  return device24 === true ? 24 : device24 === false ? 12 : null;
}

// Intl options with the hour cycle of `hours` – only where they show a time
// of day (hour or timeStyle); dates alone stay as they are. hourCycle
// rather than hour12 (hour12: false reads "24:05" at midnight in some
// engines). 12 hours with "2-digit" hours would read "09:05 PM": numeric.
export function withClock(options: Intl.DateTimeFormatOptions, hours: ClockHours): Intl.DateTimeFormatOptions {
  if (hours === null || (options.hour === undefined && options.timeStyle === undefined)) return options;
  const rest = { ...options };
  delete rest.hour12;
  if (hours === 24) return { ...rest, hourCycle: "h23" };
  return { ...rest, hourCycle: "h12", ...(rest.hour === "2-digit" ? { hour: "numeric" } : {}) };
}
