// The server's time and texts made of it. A television's own clock may be
// wrong (§10): the time of the last state goes on with the monotonic clock.
import type { DisplayTexts } from "../texts";
import type { State } from "./model";

let base = Date.now(),
  mark = performance.now(),
  wall = Date.now();
export const now = () => base + (performance.now() - mark);
export function sync(at: number) {
  base = at;
  mark = performance.now();
  wall = Date.now();
}
// Whether the device slept or its clock was set: the monotonic clock may
// have stood still, so the server's time has to be asked for again.
export function jumped() {
  const off = Math.abs(Date.now() - wall - (performance.now() - mark)) > 5000;
  if (off) sync(now());
  return off;
}

let locale: Pick<State, "lang" | "zone" | "hour12"> = { lang: "en", zone: "UTC", hour12: false };
let texts: Partial<DisplayTexts> = {};
const formats = new Map<string, Intl.DateTimeFormat>();
export function setLocale(next: Pick<State, "lang" | "zone" | "hour12">) {
  if (next.lang !== locale.lang || next.zone !== locale.zone || next.hour12 !== locale.hour12) formats.clear();
  locale = { lang: next.lang, zone: next.zone, hour12: next.hour12 };
}
export function setTexts(next: DisplayTexts) {
  texts = next;
  formats.clear();
}
export function say(key: keyof DisplayTexts, ...values: (string | number)[]) {
  return (texts[key] || "").replace(/\{(\d)\}/g, (_, i) => String(values[Number(i)] ?? ""));
}
function format(options: Intl.DateTimeFormatOptions, zone = locale.zone) {
  const key = zone + JSON.stringify(options);
  let found = formats.get(key);
  if (!found) {
    try {
      found = new Intl.DateTimeFormat(texts.tag || locale.lang, { ...options, timeZone: zone });
    } catch {
      // A television without the zone's or the language's data.
      found = new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" });
    }
    formats.set(key, found);
  }
  return found;
}
export const time = (at: number) => format({ hour: locale.hour12 ? "numeric" : "2-digit", minute: "2-digit", hour12: locale.hour12 }).format(at);
export const longDate = (at: number) => format({ weekday: "long", day: "numeric", month: "long" }).format(at);
export const shortDate = (at: number) => format({ day: "numeric", month: "short", year: "numeric" }).format(at);
// Days as YYYY-MM-DD are the same everywhere: read and written in UTC.
const noon = (day: string) => Date.parse(`${day}T12:00:00Z`);
export const weekday = (day: string) => format({ weekday: "short" }, "UTC").format(noon(day));
export const dayMonth = (day: string) => format({ day: "numeric", month: "short" }, "UTC").format(noon(day));
export const addDays = (day: string, days: number) => new Date(noon(day) + days * 86_400_000).toISOString().slice(0, 10);
export function today(at = now()) {
  const parts: Record<string, string> = {};
  for (const part of format({ year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at)) parts[part.type] = part.value;
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : new Date(at).toISOString().slice(0, 10);
}
export const hour = (at = now()) => Number(format({ hour: "2-digit", hour12: false }).format(at).replace(/\D/g, "")) % 24;
