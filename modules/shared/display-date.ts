// Display instants in the viewer's zone unless the caller specifies a zone.
// Keep calendar-only values in their original day (pass UTC for UTC midnight).
import { displayTimeZone as currentDisplayTimeZone } from "@/modules/shared/date-values";
export { displayTimeZone, displayTimeZoneSnapshot, hasManagedDisplayTimeZone, setDisplayTimeZone, subscribeDisplayTimeZone } from "@/modules/shared/date-values";
type Instant = Date | number;
const pad = (n: number) => String(n).padStart(2, "0");

// A single cached formatter keeps repeated rows cheap without accumulating
// entries for arbitrary time zones supplied by a workspace.
let cached: { zone: string; formatter: Intl.DateTimeFormat } | undefined;
function parts(value: Instant, zone?: string) {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime())) return null;
  if (!zone || zone === "UTC") {
    const year = zone ? at.getUTCFullYear() : at.getFullYear();
    return {
      year: String(year).padStart(4, "0"),
      month: pad((zone ? at.getUTCMonth() : at.getMonth()) + 1),
      day: pad(zone ? at.getUTCDate() : at.getDate()),
      hour: pad(zone ? at.getUTCHours() : at.getHours()),
      minute: pad(zone ? at.getUTCMinutes() : at.getMinutes()),
      second: pad(zone ? at.getUTCSeconds() : at.getSeconds()),
    };
  }
  if (cached?.zone !== zone) {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    cached = { zone, formatter };
  }
  const result = Object.fromEntries(cached.formatter.formatToParts(at).map(({ type, value }) => [type, value]));
  result.year = result.year.padStart(4, "0");
  return result;
}

type Parts = NonNullable<ReturnType<typeof parts>>;
const date = (p: Parts) => `${p.year}-${p.month}-${p.day}`;
const time = (p: Parts, seconds: boolean) => `${p.hour}:${p.minute}${seconds ? ":" + p.second : ""}`;

export function displayDate(value: Instant, timeZone?: string): string {
  const p = parts(value, timeZone ?? currentDisplayTimeZone());
  return p ? date(p) : "";
}
export function displayTime(value: Instant, timeZone?: string, seconds = false): string {
  const p = parts(value, timeZone ?? currentDisplayTimeZone());
  return p ? time(p, seconds) : "";
}
export function displayDateTime(value: Instant, timeZone?: string, seconds = false): string {
  const p = parts(value, timeZone ?? currentDisplayTimeZone());
  return p ? `${date(p)} ${time(p, seconds)}` : "";
}
export function displayWeekdayDate(value: Instant, tag: string | undefined, weekday: "short" | "long", timeZone?: string): string {
  const zone = timeZone ?? currentDisplayTimeZone();
  const day = displayDate(value, zone);
  if (!day) return "";
  return `${day} (${new Intl.DateTimeFormat(tag, { weekday, timeZone: zone }).format(value)})`;
}
