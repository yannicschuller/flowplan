import { isLocale, localeTag, translate, weekStart, type Locale } from "./i18n";

// The language tag for dates and numbers in the browser: the page's language
// (switching it reloads the page). German on the server; server components
// that render for readers pass their language explicitly.
export const PAGE_LOCALE: Locale =
  typeof document !== "undefined" && isLocale(document.documentElement.lang) ? document.documentElement.lang : "de";
export const LOCALE_TAG = localeTag(PAGE_LOCALE);
// The first column of calendars in the browser.
export const WEEK_START = weekStart(PAGE_LOCALE);
// For texts outside of components (tables, helpers) in the browser.
export const tr = (de: string, en: string) => translate(PAGE_LOCALE)(de, en);
// One date formatter per language and options: building one takes about a
// hundred times as long as writing a date with it, and a table, calendar or
// timeline writes hundreds of dates on every render.
const formatters = new Map<string, Intl.DateTimeFormat>();
export function dateFormatter(tag: string, options: Intl.DateTimeFormatOptions) {
  const key = `${tag}|${JSON.stringify(options)}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(tag, options);
    if (formatters.size < 200) formatters.set(key, found);
  }
  return found;
}
// A day ("2026-05-04") as `options` say, for the day itself in any zone.
export const dayText = (day: string, tag: string, options: Intl.DateTimeFormatOptions) => dateFormatter(tag, { ...options, timeZone: "UTC" }).format(Date.parse(`${day}T00:00:00Z`));
// A time of day in 12 hours: "2:30 PM", and in the words of Korean and
// Chinese pages, where they go in front ("오후 2:30", "下午2:30", as Intl
// writes them elsewhere). Here because lib/date-values.ts uses it
// and must not load the clock's modules (#1163).
export function twelveHours(hour: number, minutes: string, tag: string) {
  if (/^(ko|zh)\b/i.test(tag)) {
    const at = new Date(Date.UTC(2026, 0, 1, hour, Number(minutes) || 0));
    return dateFormatter(tag, { hour: "numeric", minute: "2-digit", hourCycle: "h12", timeZone: "UTC" }).format(at);
  }
  return `${hour % 12 || 12}:${minutes} ${hour < 12 ? "AM" : "PM"}`;
}
