import { Temporal } from "@js-temporal/polyfill";
import { languageHours, withClock, type ClockHours } from "./clock-pref";
import { instantOf, isTimed, localValue, validDateValue, validZone } from "./date-values";
import type { Row } from "./record-types";

// Its own module, server side: modules/shared/date-values.ts is in the browser's shared
// code, and importing modules/shared/clock-pref.ts from it put the Temporal polyfill
// into the sign-in page's chunk (#1163). The browser has modules/ui/clock-date.ts.
// A date value in the words of the reader (#1157): their language (`tag`)
// and clock (`hours`; null: the language's) – "Dec 16, 2026, 8:00 AM
// (UTC+01:00)" in English with 12 hours, "16. Dez. 2026, 08:00
// (UTC+01:00)" in German – for texts written when they are sent or shown
// (a date property's reminder), on the server as in the browser.
export function formatDateValueFor(value: Row["cells"][string], zone: string, tag: string, hours: ClockHours) {
  if (!validDateValue(value) || !validZone(zone)) return String(value ?? "");
  const local = localValue(value, zone);
  const date = Temporal.PlainDate.from(local.slice(0, 10)).toLocaleString(tag, { day: "numeric", month: "short", year: "numeric" });
  if (!isTimed(value)) return date;
  const wall = new Date(`${local.slice(0, 16)}:00Z`);
  const time = new Intl.DateTimeFormat(tag, withClock({ hour: "2-digit", minute: "2-digit", timeZone: "UTC" }, hours ?? languageHours(tag))).format(wall);
  try {
    return `${date}, ${time} (UTC${instantOf(value, zone).toZonedDateTimeISO(zone).offset})`;
  } catch {
    // A floating, ambiguous or nonexistent wall time of an old import.
    return `${date}, ${time}`;
  }
}
