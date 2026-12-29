import { currentClockHours } from "./clock";
import { languageHours, withClock, type ClockHours } from "./clock-pref";
import { translate } from "./i18n";
import { LOCALE_TAG, PAGE_LOCALE, twelveHours } from "./locale-tag";
import { meetingDay, meetingWhen } from "./scheduling/when-text";

// The clock of a date property's times (#327, #1276): "24" or "12" where
// the property sets its own time format; otherwise ("Automatisch", also
// every property that never chose one) the reader's – `hours` where the
// caller knows the reader (the server, for a person or a visitor), else
// this page's clock (lib/clock.ts: the person's setting, the device's or
// the browser's regional clock), else what the page's language uses (on the
// server: German, 24 hours – exports, calendar feeds and texts without a
// reader stay as they were).
export function propertyClock(time?: string, hours?: ClockHours): 24 | 12 {
  if (time === "24") return 24;
  if (time === "12") return 12;
  return hours ?? currentClockHours() ?? languageHours(LOCALE_TAG) ?? 24;
}
// "14:30" or "2:30 PM", in the words of the language `tag`.
export function clockText(hour: number, minutes: number | string, clock: 24 | 12, tag: string = LOCALE_TAG) {
  const mm = String(minutes).padStart(2, "0");
  return clock === 12 ? twelveHours(hour, mm, tag) : `${String(hour).padStart(2, "0")}:${mm}`;
}

// A date value (a date reminder's, #1157) in the page's language and the
// person's clock: "Dec 16, 2026, 8:00 AM (UTC+01:00)" – like
// lib/date-values.ts formatDateValueFor on the server, but with Intl only.
// The inbox and the home widget load this; the Temporal polyfill of
// lib/date-values.ts would put about 30 KB into every page's shared code
// (the sign-in page's too).
const SHAPE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

function validZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// "+01:00" for the zone at that instant, or null.
function offsetAt(at: Date, zone: string): string | null {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  if (!name) return null;
  if (name === "GMT") return "+00:00";
  const m = /^GMT([+-]\d{2}):?(\d{2})?$/.exec(name);
  return m ? `${m[1]}:${m[2] ?? "00"}` : null;
}

// `own`: a date property's own time format ("12", "24"; #1276), which wins
// over the person's clock.
export function formatDateValueHere(value: string, zone: string, own?: string): string {
  const clock = own === "12" ? 12 : own === "24" ? 24 : (currentClockHours(LOCALE_TAG) ?? languageHours(LOCALE_TAG));
  return formatDateValueIntl(value, zone, LOCALE_TAG, clock);
}

// A scheduled meeting's time (#1276, lib/scheduling/when-text.ts) in the
// page's language, the person's clock and – in the browser – the time zone
// the person is in: the inbox's meeting lines.
export function meetingWhenHere(at: number, minutes: number, zone: string, allDay = false): string {
  if (allDay) {
    const day = meetingDay(at, zone, LOCALE_TAG);
    return translate(PAGE_LOCALE)(`${day}, ganztägig`, `${day}, all day`);
  }
  return meetingWhen(at, minutes, typeof window === "undefined" ? zone : Intl.DateTimeFormat().resolvedOptions().timeZone || zone, LOCALE_TAG, currentClockHours(LOCALE_TAG) ?? languageHours(LOCALE_TAG));
}

export function formatDateValueIntl(value: string, zone: string, tag: string, clock: ClockHours): string {
  const hours = clock ?? languageHours(tag);
  const m = SHAPE.exec(value);
  if (!m || !validZone(zone)) return value;
  const [, y, mo, d, hh, mm, off] = m;
  if (hh === undefined) {
    return new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
      new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d))),
    );
  }
  // A value with an offset is an instant, shown in the zone; one without is
  // the wall time in the zone already.
  let wall: Date;
  let instant: Date;
  if (off) {
    instant = new Date(value);
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
        .formatToParts(instant)
        .map((p) => [p.type, p.value]),
    );
    wall = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute)));
  } else {
    wall = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm)));
    // The instants that show this wall time in the zone: none in a gap,
    // two when the clocks go back – then, like the server, no offset.
    const shift = (o: string | null) => (o ? (o.startsWith("-") ? -1 : 1) * (Number(o.slice(1, 3)) * 60 + Number(o.slice(4, 6))) : 0);
    const wallOf = (at: Date) => {
      const p = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
          .formatToParts(at)
          .map((x) => [x.type, x.value]),
      );
      return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute));
    };
    const candidates = [...new Set([-12, 12].map((h) => shift(offsetAt(new Date(wall.getTime() + h * 3_600_000), zone))))]
      .map((minutes) => new Date(wall.getTime() - minutes * 60_000))
      .filter((at) => wallOf(at) === wall.getTime());
    if (candidates.length !== 1) {
      const date = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(wall);
      const time = new Intl.DateTimeFormat(tag, withClock({ hour: "2-digit", minute: "2-digit", timeZone: "UTC" }, hours)).format(wall);
      return `${date}, ${time}`;
    }
    instant = candidates[0];
  }
  const date = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(wall);
  const time = new Intl.DateTimeFormat(tag, withClock({ hour: "2-digit", minute: "2-digit", timeZone: "UTC" }, hours)).format(wall);
  const offset = offsetAt(instant, zone);
  return offset ? `${date}, ${time} (UTC${offset})` : `${date}, ${time}`;
}
