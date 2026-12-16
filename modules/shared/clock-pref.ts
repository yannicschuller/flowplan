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

// Upstream picks the person's choice, the device's, the browser's region
// or the language's clock (#1117); this UI always shows 24 hours.
export function clockHours(_pref: ClockPref, _device24?: boolean | null, _regional24?: boolean | null): ClockHours {
  return 24;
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
    const text = z.string().safeParse(tag);
    if (!text.success) continue;
    const parts = text.data.split(/[-_]/);
    if (parts.length < 2 || parts[0].toLowerCase() !== language) continue;
    const hours = languageHours(parts.join("-"));
    if (hours !== null) return hours === 24;
  }
  return null;
}

// h23 keeps midnight at 00:00, including in English (US).
export function withClock(options: Intl.DateTimeFormatOptions, _hours: ClockHours): Intl.DateTimeFormatOptions {
  if (options.hour === undefined && options.timeStyle === undefined) return options;
  const rest = { ...options };
  delete rest.hour12;
  return { ...rest, hourCycle: "h23", ...(!!rest.hour && { hour: "2-digit" }) };
}
