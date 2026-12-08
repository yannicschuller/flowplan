// A date in the text of a page (#983): "@morgen", "@next friday 2pm" in the
// mention dialog insert a date chip – an inline atom (lib/date-chip-node.ts)
// that keeps an unambiguous value and is shown in each reader's own format.
//
// The value: a day ("2026-12-08"), or a day and a time of day in a time
// zone ("2026-12-08", "14:00", "Europe/Berlin"). The zone is the one of the
// person who wrote it; a reader elsewhere sees the same moment in their own
// zone. A zone may also be a fixed offset ("+01:00", from imported text
// that names no zone).
//
// Stored as <time data-date-chip datetime="2026-12-08T14:00+01:00"
// data-zone="Europe/Berlin">2026-12-08T14:00+01:00</time>: the ISO text is
// what search, plain-text copies and the Markdown export read.
//
// Client- and server-safe, no editor or DOM needed.
import { withClock, type ClockHours } from "./clock-pref";

export type DateChipValue = { date: string; time: string; zone: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const OFFSET = /^[+-](?:[01]\d|2[0-3]):[0-5]\d$/;
// "2026-12-08", "2026-12-08T14:00", "…T14:00:00", "…+01:00", "…Z".
const ISO = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d{1,9})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;

export function validDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY.test(value) || value < "0001-01-01") return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
const ianaZones = new Map<string, boolean>();
export function validChipZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  if (OFFSET.test(value)) return true;
  if (/^[+-]/.test(value)) return false;
  let known = ianaZones.get(value);
  if (known === undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      known = true;
    } catch {
      known = false;
    }
    if (ianaZones.size < 500) ianaZones.set(value, known);
  }
  return known;
}

// The value as it may be stored: a valid day; a time only with a zone.
export function cleanDateChip(raw: { date?: unknown; time?: unknown; zone?: unknown } | null | undefined): DateChipValue | null {
  if (!raw || !validDay(raw.date)) return null;
  const time = typeof raw.time === "string" && TIME.test(raw.time) ? raw.time : "";
  const zone = time && validChipZone(raw.zone) ? String(raw.zone) : "";
  return time && zone ? { date: raw.date, time, zone } : { date: raw.date, time: "", zone: "" };
}

// Zone arithmetic with Intl only: this module is part of every document
// (the editor's schema and read-only pages), and the Temporal polyfill would
// add about 80 KB to the shared JavaScript.
const zoneFormats = new Map<string, Intl.DateTimeFormat>();
function wallIn(zone: string, ms: number) {
  let f = zoneFormats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    zoneFormats.set(zone, f);
  }
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value;
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}
// The zone's offset from UTC at a moment, in milliseconds.
function offsetMs(zone: string, ms: number) {
  const w = wallIn(zone, ms);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}
// A wall time in a zone as a moment. A time the clock change repeats: the
// earlier one; a time it skips: moved on by the gap (as Temporal's
// "compatible" does).
function wallToMs(date: string, time: string, zone: string) {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (!Number.isFinite(wall)) throw new RangeError("Invalid date");
  const before = offsetMs(zone, wall - 86_400_000),
    after = offsetMs(zone, wall + 86_400_000);
  const fits = [wall - before, wall - after].filter((t) => t + offsetMs(zone, t) === wall);
  return fits.length ? Math.min(...fits) : wall - before;
}
function offsetText(ms: number) {
  const minutes = Math.round(ms / 60_000),
    abs = Math.abs(minutes);
  return `${minutes < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}
// A moment as the wall date and time ("HH:MM") in a zone.
function msToWall(ms: number, zone: string) {
  const w = wallIn(zone, ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return { date: `${String(w.y).padStart(4, "0")}-${two(w.mo)}-${two(w.d)}`, time: `${two(w.h)}:${two(w.mi)}` };
}
function parseInstant(iso: string) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new RangeError("Invalid instant");
  return ms;
}

// The moment of a timed value (epoch milliseconds), null for a day.
export function chipInstant(value: DateChipValue): number | null {
  if (!value.time || !value.zone) return null;
  try {
    if (OFFSET.test(value.zone)) return Date.parse(`${value.date}T${value.time}:00${value.zone}`);
    // A wall time the clock change skips or repeats: the earlier reading.
    return wallToMs(value.date, value.time, value.zone);
  } catch {
    return null;
  }
}
// The UTC offset of a timed value ("+01:00").
function offsetOf(value: DateChipValue) {
  if (OFFSET.test(value.zone)) return value.zone;
  try {
    return offsetText(offsetMs(value.zone, wallToMs(value.date, value.time, value.zone)));
  } catch {
    return "Z";
  }
}
// The ISO text: "2026-12-08" or "2026-12-08T14:00+01:00".
export function chipIso(value: DateChipValue) {
  if (!value.time || !value.zone) return value.date;
  const offset = offsetOf(value);
  return `${value.date}T${value.time}${offset === "+00:00" ? "Z" : offset}`;
}
// Back from the ISO text (and, when given, the zone it was written in). A
// time with an offset and no zone keeps the offset as its zone; a time
// without either is read in `fallbackZone` (an import, the reader's zone).
export function chipFromIso(iso: unknown, zone?: unknown, fallbackZone = ""): DateChipValue | null {
  const m = typeof iso === "string" ? ISO.exec(iso.trim()) : null;
  if (!m || !validDay(m[1])) return null;
  if (!m[2]) return { date: m[1], time: "", zone: "" };
  const offset = m[3] === "Z" ? "+00:00" : m[3];
  if (validChipZone(zone) && !OFFSET.test(String(zone))) {
    if (!offset) return cleanDateChip({ date: m[1], time: m[2], zone });
    // The moment counts: shown as the wall time in the named zone.
    try {
      return cleanDateChip({ ...msToWall(parseInstant(`${m[1]}T${m[2]}:00${offset}`), String(zone)), zone });
    } catch {
      return null;
    }
  }
  if (offset) return cleanDateChip({ date: m[1], time: m[2], zone: offset === "+00:00" ? "UTC" : offset });
  return cleanDateChip({ date: m[1], time: m[2], zone: validChipZone(zone) ? zone : fallbackZone });
}
// The value of a stored element (<time data-date-chip datetime data-zone>).
export function chipFromElement(el: { getAttribute(name: string): string | null }) {
  return chipFromIso(el.getAttribute("datetime"), el.getAttribute("data-zone"));
}

// ---- Showing a chip ----

export type ChipFormat = {
  // The reader's language tag ("de-DE", "en-US": 12 hours) and zone.
  tag: string;
  zone: string;
  // The reader's clock (#986, lib/clock-pref.ts): 24 or 12 hours; none or null:
  // the language's.
  hours?: ClockHours;
  // Today for the reader ("2026-12-07"): the year is left out in the
  // current one.
  today?: string;
};
function zoneOr(zone: string) {
  return validChipZone(zone) ? zone : "UTC";
}
// What the chip shows ("Di., 8. Dez., 14:00") and its tooltip (the full
// date, and the time where it was written when that zone differs).
export function formatDateChip(value: DateChipValue, format: ChipFormat) {
  const at = chipInstant(value);
  if (at === null) {
    const day = Date.parse(`${value.date}T12:00:00Z`);
    const year = !format.today || format.today.slice(0, 4) !== value.date.slice(0, 4);
    return {
      label: new Intl.DateTimeFormat(format.tag, { weekday: "short", day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(day),
      title: new Intl.DateTimeFormat(format.tag, { dateStyle: "full", timeZone: "UTC" }).format(day),
    };
  }
  const zone = zoneOr(format.zone);
  const shownDay = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  const year = !format.today || format.today.slice(0, 4) !== shownDay.slice(0, 4);
  const hours = format.hours ?? null;
  const label = new Intl.DateTimeFormat(
    format.tag,
    withClock(
      {
        weekday: "short",
        day: "numeric",
        month: "short",
        ...(year ? { year: "numeric" } : {}),
        hour: "numeric",
        minute: "2-digit",
        timeZone: zone,
      },
      hours,
    ),
  ).format(at);
  let title = new Intl.DateTimeFormat(format.tag, withClock({ dateStyle: "full", timeStyle: "short", timeZone: zone }, hours)).format(at);
  // Written elsewhere: also the day and time as written, with its zone.
  if (sameOffset(value, at, zone) === false) {
    const wall = Date.parse(`${value.date}T${value.time}:00Z`);
    const written = new Intl.DateTimeFormat(format.tag, withClock({ dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }, hours)).format(wall);
    title += ` · ${written} (${OFFSET.test(value.zone) ? `UTC${value.zone}` : value.zone})`;
  }
  return { label, title };
}
// Whether the reader's zone shows the written time unchanged.
function sameOffset(value: DateChipValue, at: number, zone: string) {
  try {
    const reader = offsetText(offsetMs(zone, at));
    return reader === offsetOf(value);
  } catch {
    return null;
  }
}

// The value the date field of the chip's dialog (components/date-input.tsx)
// starts from, and the chip value its answer stands for: a day, or a
// moment ("…Z") read in `zone`.
export function chipFieldValue(value: DateChipValue) {
  return chipIso(value);
}
export function chipFromField(next: string, zone: string): DateChipValue | null {
  if (!next) return null;
  if (validDay(next)) return { date: next, time: "", zone: "" };
  try {
    return cleanDateChip({ ...msToWall(parseInstant(next), zone), zone });
  } catch {
    return null;
  }
}
