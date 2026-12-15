import { z } from "zod";

// Existing clients still read and write these settings. They do not
// change the fixed 24-hour display used by this UI.
export const CLOCK_PREFS = ["auto", "24", "12"] as const;
export type ClockPref = (typeof CLOCK_PREFS)[number];
export const DEFAULT_CLOCK: ClockPref = "auto";
export const clockPrefSchema = z.enum(CLOCK_PREFS);
// 24 or 12 hours, or null: what the language uses.
export type ClockHours = 24 | 12 | null;

// What a stored value means: anything unknown is automatic.
export function clockPrefOf(value: z.JSONType | undefined): ClockPref {
  return value === "24" || value === "12" ? value : DEFAULT_CLOCK;
}

export function clockHours(_pref: ClockPref, _device24?: boolean | null): ClockHours {
  return 24;
}

// h23 keeps midnight at 00:00, including in English (US).
export function withClock(options: Intl.DateTimeFormatOptions, _hours: ClockHours): Intl.DateTimeFormatOptions {
  if (options.hour === undefined && options.timeStyle === undefined) return options;
  const rest = { ...options };
  delete rest.hour12;
  return { ...rest, hourCycle: "h23", ...(!!rest.hour && { hour: "2-digit" }) };
}
