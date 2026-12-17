import { z } from "zod";

// "Uhrzeit" (#986, Settings → Appearance → Language and appearance): times
// of day in 24 or 12 hours, per person on all devices.
//   auto – the device's setting where Flowplan learns it: the iPhone, iPad
//          and Android app tells the page (window.FlowplanApp.hours24,
//          flowplan-app's bridge; again with the event "flowplan:clock"
//          when the app returns to the foreground), the desktop app may do
//          the same (window.FlowplanDesktop.hours24). Otherwise the
//          browser's regional format where it names one for the page's
//          language (navigator.languages: "en-GB", "en-DK" read 24 hours,
//          "en-US" 12, #1117), and only then what the page's language uses
//          ("English (US)" reads 12 hours). In 12 hours never with a
//          leading zero ("1:05 PM", not "01:05 PM").
//   24   – always 24 hours ("21:05"), in every language.
//   12   – always 12 hours ("9:05 PM"), in every language.
// Stored on the server (users.clock: NULL = auto), delivered with the
// bootstrap. Database date properties follow it unless they set their own
// time format (#327, #1276, Field.timeFormat "24"/"12"; unset: automatic –
// the reader's clock, lib/clock-date.ts propertyClock). Texts the server
// writes for a person (e-mails, digests, push notifications, messengers,
// meeting invitations) follow their setting; on "automatic" the clock their
// devices last reported (users.device_hours24, PUT /api/me/device-clock),
// else the regional format of their request, else the language
// (lib/user-clock.ts).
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
// device's (true: 24 hours), else the browser's regional format, else the
// language's (null).
export function clockHours(pref: ClockPref, device24?: boolean | null, regional24?: boolean | null): ClockHours {
  if (pref === "24") return 24;
  if (pref === "12") return 12;
  const known = typeof device24 === "boolean" ? device24 : typeof regional24 === "boolean" ? regional24 : null;
  return known === true ? 24 : known === false ? 12 : null;
}

// The clock a language tag uses by itself ("en-GB" 24, "en-US" 12), or null
// where Intl does not say (an unknown tag, no tag).
const tagHours = new Map<string, ClockHours>();
export function languageHours(tag: string | undefined): ClockHours {
  if (!tag) return null;
  let hours = tagHours.get(tag);
  if (hours === undefined) {
    try {
      const cycle = new Intl.DateTimeFormat(tag, { hour: "numeric" }).resolvedOptions().hourCycle;
      hours = cycle === "h23" || cycle === "h24" ? 24 : cycle === "h11" || cycle === "h12" ? 12 : null;
    } catch {
      hours = null;
    }
    tagHours.set(tag, hours);
  }
  return hours;
}

// The browser's regional format for the page's language (#1117): the first
// of the browser's languages (navigator.languages) in the same language
// with a region – "English" with "en-DK" or "en-GB" in the browser reads 24
// hours, with "en-US" 12. true: 24 hours; null where none names a region
// for that language (a German page in a browser set to "en-US" keeps
// German's clock).
export function regionalHours24(pageTag: string | undefined, browserTags: readonly unknown[]): boolean | null {
  if (!pageTag) return null;
  const language = pageTag.split(/[-_]/)[0].toLowerCase();
  for (const tag of browserTags) {
    if (typeof tag !== "string") continue;
    const parts = tag.split(/[-_]/);
    if (parts.length < 2 || parts[0].toLowerCase() !== language) continue;
    const hours = languageHours(parts.join("-"));
    if (hours !== null) return hours === 24;
  }
  return null;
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
