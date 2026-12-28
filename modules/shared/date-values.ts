import { LOCALE_TAG, tr } from "@/modules/i18n/locale-tag";
import type { Row } from "@/modules/shared/record-types";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

const dateText = z.string();
function isDateText(value: Row["cells"][string]): value is string {
  return dateText.safeParse(value).success;
}

const datePattern =
  /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
export function isTimed(value: Row["cells"][string]): value is `${string}T${string}` {
  return isDateText(value) && value.includes("T");
}
export function validDateValue(value: Row["cells"][string]): value is string {
  if (!isDateText(value) || !datePattern.test(value) || value < "0001-01-01")
    return false;
  try {
    Temporal.PlainDate.from(value.slice(0, 10));
    if (isTimed(value)) {
      Temporal.PlainDateTime.from(value.replace(/(?:Z|[+-]\d{2}:\d{2})$/, ""));
      if (hasOffset(value)) Temporal.Instant.from(value);
    }
    return true;
  } catch {
    return false;
  }
}
export function validZone(value: string) {
  if (!value || value.length > 100 || /^[+-]/.test(value)) return false;
  try {
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(value);
    return true;
  } catch {
    return false;
  }
}
export function browserZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
// Instance display zone, set from the bootstrap in the browser only. Keeping
// this state out of the server module instance prevents one request's setting
// from leaking into another request during SSR.
let instanceDisplayZone: string | null | undefined;
const displayZoneEvent = "flowplan:display-time-zone";
export function setDisplayTimeZone(zone: string | null | undefined) {
  if (globalThis.window === undefined) return;
  const next = isDateText(zone) && validZone(zone) ? zone : null;
  if (instanceDisplayZone === next) return;
  instanceDisplayZone = next;
  window.dispatchEvent(new Event(displayZoneEvent));
}
export function displayTimeZone() {
  return globalThis.window !== undefined && instanceDisplayZone
    ? instanceDisplayZone
    : browserZone();
}
export function hasManagedDisplayTimeZone() {
  return globalThis.window !== undefined && instanceDisplayZone !== undefined && instanceDisplayZone !== null;
}
export function subscribeDisplayTimeZone(onChange: () => void) {
  if (globalThis.window === undefined) return () => {};
  window.addEventListener(displayZoneEvent, onChange);
  return () => window.removeEventListener(displayZoneEvent, onChange);
}
// A stable primitive for useSyncExternalStore and a server snapshot that
// always uses the host's local zone until the browser bootstrap arrives.
export function displayTimeZoneSnapshot() {
  return `${hasManagedDisplayTimeZone() ? "managed" : "local"}|${displayTimeZone()}`;
}
// Records keep "Created time" and "Edited time" as SQLite CURRENT_TIMESTAMP
// text ("2026-11-05 17:39:02", UTC without a zone). Formulas and rollups read
// them as ISO instants ("2026-11-05T17:39:02Z", issue #129); other values
// pass unchanged.
export function sqlTimestampToIso<T>(value: T): T | string {
  if (!isDateText(value)) return value;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)$/.exec(value);
  return m ? `${m[1]}T${m[2]}Z` : value;
}
export function hasOffset(value: string) {
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(value);
}
export type TimeChoice = "reject" | "earlier" | "later";
type DateDraft = { local: string; occurrence: TimeChoice };
function wallTimeChoices(local: string, zone: string) {
  if (!validDateValue(local) || !isTimed(local) || hasOffset(local) || !validZone(zone)) return null;
  const plain = Temporal.PlainDateTime.from(local);
  const earlier = plain.toZonedDateTime(zone, { disambiguation: "earlier" });
  const later = plain.toZonedDateTime(zone, { disambiguation: "later" });
  // Both Temporal choices shift nonexistent wall times.
  const exists = earlier.toPlainDateTime().equals(plain) && later.toPlainDateTime().equals(plain);
  return { earlier, later, exists, repeated: exists && earlier.epochMilliseconds !== later.epochMilliseconds };
}
export function localToInstant(
  local: string,
  zone: string,
  choice: TimeChoice = "reject",
) {
  const choices = wallTimeChoices(local, zone);
  if (!choices) throw new Error("Bitte Datum, Uhrzeit und Zeitzone prüfen.");
  if (!choices.exists)
    throw new Error(
      "Diese Uhrzeit existiert wegen der Zeitumstellung nicht. Bitte eine andere Uhrzeit wählen.",
    );
  if (choices.repeated && choice === "reject")
    throw new Error(
      "Diese Uhrzeit kommt zweimal vor. Bitte erstes oder zweites Vorkommen wählen.",
    );
  return (choice === "later" ? choices.later : choices.earlier).toInstant().toString();
}
// Whether a local wall time occurs twice in `zone` (the hour repeated when
// the clocks go back), so the field has to ask which occurrence is meant.
export function repeatedLocalTime(local: string, zone: string) {
  return wallTimeChoices(local, zone)?.repeated ?? false;
}
export function instantOf(value: string, zone: string) {
  if (!validDateValue(value) || !isTimed(value) || !validZone(zone))
    throw new Error("Ungültiger Zeitpunkt.");
  return Temporal.Instant.from(
    hasOffset(value) ? value : localToInstant(value, zone),
  );
}
export function localValue(value: Row["cells"][string], zone: string) {
  if (!validDateValue(value)) return "";
  if (!isTimed(value)) return value;
  if (!hasOffset(value)) return value;
  return instantOf(value, zone)
    .toZonedDateTimeISO(zone)
    .toPlainDateTime()
    .toString({ smallestUnit: "millisecond" });
}
// The value of a date field (modules/ui/ui/date-input.tsx): whole minutes
// without seconds, so the field shows "08:30", not "08:30:00.000".
export function fieldValue(value: Row["cells"][string], zone: string) {
  const local = localValue(value, zone);
  return isTimed(local) ? local.replace(/(T\d{2}:\d{2}):00(?:\.0+)?$/, "$1") : local;
}
// `style.time`: "12" for "2:30 PM", else "14:30". A date property's own
// format or the reader's clock is resolved by the caller (modules/database-model/field-format.ts
// formatFieldDate, modules/ui/clock-date.ts propertyClock): this module stays free
// of the clock's modules – importing them regrouped the browser's shared
// chunks and put the Temporal polyfill into the sign-in page's (#1163).
export function formatDateValue(
  value: Row["cells"][string],
  zone = displayTimeZone(),
  // `tag`: another language than the page's (server-rendered pages: the reader's).
  style: { date?: string; time?: string; tag?: string } = {},
) {
  if (!validDateValue(value)) return String(value ?? "");
  const local = localValue(value, zone);
  const day = Temporal.PlainDate.from(local.slice(0, 10));
  const pad = (n: number, size = 2) => String(n).padStart(size, "0");
  const date =
    !style.date || style.date === "iso"
      ? day.toString()
      : style.date === "eu"
        ? `${pad(day.day)}.${pad(day.month)}.${pad(day.year, 4)}`
        : style.date === "us"
          ? `${pad(day.month)}/${pad(day.day)}/${pad(day.year, 4)}`
          : day.toLocaleString(style.tag || LOCALE_TAG, {
              day: "numeric",
              month: style.date === "long" ? "long" : "short",
              year: "numeric",
            });
  if (!isTimed(value)) return date;
  const hours = Number(local.slice(11, 13)),
    minutes = local.slice(14, 16);
  const time =
    style.time === "12"
      ? `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`
      : local.slice(11, 16);
  const text = `${date}${style.date || style.time ? ", " : " "}${time}`;
  try {
    // Validate that a timestamp can be interpreted in this zone, but keep
    // its offset out of the visible value. The stored instant remains intact.
    instantOf(value, zone);
    return text;
  } catch {
    // Old imports can contain a floating, ambiguous or nonexistent wall time.
    return `${text} (${tr("Zeitzone prüfen", "check time zone")})`;
  }
}
export function dateInZone(zone: string) {
  return Temporal.Now.zonedDateTimeISO(zone).toPlainDate().toString();
}
// "Jetzt" in a date field with a time (#904): today and the current time of
// day in `zone`, as the field's draft ("2026-12-05T14:37"). With minute
// steps (`step` > 1, a divisor of 60) the time is rounded to the nearest
// step, which can be the next day; otherwise it is the current minute, as a
// clock shows it (seconds dropped). In the hour the clocks go back twice,
// `occurrence` says which of the two it is, so the field need not ask.
export function nowInZone(
  zone: string,
  step = 1,
  now: Temporal.Instant = Temporal.Now.instant(),
): DateDraft {
  const increment = Number.isInteger(step) && step > 1 && 60 % step === 0 ? step : 1;
  const at = now.toZonedDateTimeISO(zone).round({
    smallestUnit: "minute",
    roundingIncrement: increment,
    roundingMode: increment > 1 ? "halfExpand" : "trunc",
  });
  const local = at.toPlainDateTime().toString({ smallestUnit: "minute" });
  const choices = wallTimeChoices(local, zone);
  if (!choices?.repeated) return { local, occurrence: "reject" };
  return { local, occurrence: choices.earlier.epochMilliseconds === at.epochMilliseconds ? "earlier" : "later" };
}
export { Temporal };

// ---- The value handling of a date field (modules/ui/ui/date-input.tsx) ----

// An all-day draft that is not a date ("2026-02-30").
export class InvalidDateDraft extends Error {}
const emptyDate = (value: Row["cells"][string]) => value === undefined || value === null || value === "";
// The stored value a draft stands for. An empty draft is "" – the date is
// removed, never ignored. An unchanged local time keeps the exact offset of
// the stored value (the repeated hour of a clock change).
export function draftDateValue(
  text: string,
  timed: boolean,
  occurrence: TimeChoice,
  current: Row["cells"][string],
  zone: string,
): string {
  if (!text) return "";
  if (!timed) {
    if (!validDateValue(text) || isTimed(text)) throw new InvalidDateDraft("invalid date");
    return text;
  }
  if (isTimed(current) && (text === localValue(current, zone) || text === fieldValue(current, zone)) && occurrence === "reject")
    return instantOf(current, zone).toString();
  return localToInstant(text, zone, occurrence);
}
// What a field has to save: the new value, or null when it equals the
// stored one (an empty draft on an empty field saves nothing).
export function dateToSave(next: string, current: Row["cells"][string]): string | null {
  if (emptyDate(next) && emptyDate(current)) return null;
  return next === current ? null : next;
}

// ---- Date properties without a time of day ("Mit Uhrzeit" off, #327) ----

// The refusal when a time would be added to such a property (German, as
// the server answers; modules/i18n/i18n-errors.ts has the English).
export const NO_TIME_MESSAGE = "Diese Eigenschaft hat keine Uhrzeit. Bitte nur ein Datum angeben.";
// Whether `value` would add a new time to a date property without time:
// a value that already had a time (`before`) may keep one (it can be
// moved or removed); an all-day or empty one gets none.
export function newTimeRefused(
  field: { type: string; noTime?: boolean } | undefined,
  value: Row["cells"][string],
  before: Row["cells"][string],
) {
  return !!field && field.type === "date" && !!field.noTime && isTimed(value) && !isTimed(before);
}
// The day of a value, for writes that take the date only (imports,
// automations, quick capture): "2026-05-04T09:30Z" → "2026-05-04" in `zone`.
// Other values pass unchanged.
export function dateOnly<T>(value: T, zone = "UTC"): T | string {
  if (!isTimed(value) || !validDateValue(value)) return value;
  try {
    return localValue(value, validZone(zone) ? zone : "UTC").slice(0, 10);
  } catch {
    return value.slice(0, 10);
  }
}
// The cells with a time taken off for date properties without time.
export function withoutNewTimes<T extends Row["cells"]>(
  fields: { id: string; type: string; noTime?: boolean }[],
  cells: T,
  zone?: string,
  before: Row["cells"] = {},
): T {
  let next: T | null = null;
  for (const f of fields)
    if (f.id in cells && newTimeRefused(f, cells[f.id], before[f.id])) {
      next ??= { ...cells };
      const writable: Row["cells"] = next;
      writable[f.id] = dateOnly(cells[f.id], zone);
    }
  return next || cells;
}
// The setting is stored only where it means something: `noTime: true` on a
// date property (unset is the default, with time).
export function cleanNoTime(fields: { type: string; noTime?: boolean }[]) {
  for (const f of fields) if (f.type !== "date" || !f.noTime) delete f.noTime;
}
// The instants of an all-day range (first and last day, inclusive) in a zone.
export function dayRange(first: string, last: string, zone: string): [number, number] {
  const at = (date: Temporal.PlainDate) => date.toZonedDateTime({ timeZone: zone }).epochMilliseconds;
  return [at(Temporal.PlainDate.from(first)), at(Temporal.PlainDate.from(last).add({ days: 1 }))];
}
