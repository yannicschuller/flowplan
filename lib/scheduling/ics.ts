// iCalendar invitations of scheduled meetings (#953, RFC 5545 / RFC 5546
// iTIP): METHOD:REQUEST for a new or changed meeting, METHOD:CANCEL when it
// is cancelled (or a single occurrence of a series is). Every message of a
// meeting carries the same UID; SEQUENCE grows with each change people
// should see, so calendar apps replace the earlier version instead of
// adding a second event. Times are local times with TZID and the zone's
// VTIMEZONE (its real transitions for the years the series covers), so a
// weekly meeting at 10:00 in Berlin stays at 10:00 after the clock change;
// a meeting in UTC is written in UTC. A whole-day meeting (#1901) is dates
// only (VALUE=DATE), the same day wherever it is read, and leaves the
// calendar free (TRANSP:TRANSPARENT). Pure – no database, no network
// (tests/scheduling-ics.test.ts).
import { Temporal } from "@js-temporal/polyfill";
import type { Recurrence } from "../recurrence";
import { localToMs, occurrenceEnd, type MeetingTime } from "./time";

export type IcsPerson = { name: string; email: string };
export type IcsAttendee = IcsPerson & { partstat?: "NEEDS-ACTION" | "ACCEPTED" | "DECLINED" | "TENTATIVE" };
export type IcsInput = MeetingTime & {
  method: "REQUEST" | "CANCEL" | "PUBLISH";
  uid: string;
  sequence: number;
  title: string;
  description?: string;
  url?: string;
  // The meeting room; without one the meeting's link stands there.
  location?: string;
  organizer: IcsPerson;
  attendees: IcsAttendee[];
  // DTSTAMP (ms): when this message was made.
  stamp: number;
  // A single occurrence (its original start, ms): CANCEL of one meeting of a series.
  occurrence?: number;
  prodId?: string;
};

// TEXT values: backslash, semicolon, comma and line breaks escaped.
export const icsText = (value: string) =>
  value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
// A parameter value (a name in CN=…): quoted, without quotes or controls.
const paramText = (value: string) => `"${value.replace(/["\u0000-\u001f\u007f]/g, "").replace(/[\\;,:]/g, " ").slice(0, 200)}"`;
// mailto: with an address that cannot break the line.
const mailto = (email: string) => `mailto:${email.replace(/[^\w.!#$%&'*+/=?^`{|}~@-]/g, "")}`;

// Lines longer than 75 octets are folded (CRLF and a space), never inside
// a UTF-8 character.
export function foldLine(line: string) {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  let limit = 75;
  for (const char of line) {
    const n = Buffer.byteLength(char, "utf8");
    if (size + n > limit) {
      parts.push(current);
      current = "";
      size = 0;
      limit = 74;
    }
    current += char;
    size += n;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const utc = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
};
const localStamp = (dt: Temporal.PlainDateTime) => `${pad(dt.year, 4)}${pad(dt.month)}${pad(dt.day)}T${pad(dt.hour)}${pad(dt.minute)}${pad(dt.second)}`;
const isUtc = (zone: string) => zone === "UTC" || zone === "Etc/UTC" || zone === "GMT";
// DTSTART/DTEND/RECURRENCE-ID of an instant: local with TZID, or UTC.
function timeProp(name: string, ms: number, zone: string) {
  if (isUtc(zone)) return `${name}:${utc(ms)}`;
  return `${name};TZID=${zone}:${localStamp(Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDateTime())}`;
}
// The same of a whole-day meeting: the day it starts in its zone.
function dayProp(name: string, ms: number, zone: string) {
  return `${name};VALUE=DATE:${localStamp(Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDateTime()).slice(0, 8)}`;
}
const propOf = (m: Pick<MeetingTime, "all_day">) => (m.all_day ? dayProp : timeProp);
const offsetText = (ns: number) => {
  const minutes = Math.round(ns / 60_000_000_000);
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
};

// The zone's VTIMEZONE: one STANDARD or DAYLIGHT part per transition
// between a year before `fromMs` and `toMs` (each with the offset before
// and after), or a single STANDARD part for a zone without transitions.
export function vtimezone(zone: string, fromMs: number, toMs: number): string[] {
  const lines = ["BEGIN:VTIMEZONE", `TZID:${zone}`];
  let at = Temporal.Instant.fromEpochMilliseconds(fromMs - 366 * 86_400_000).toZonedDateTimeISO(zone);
  const parts: string[][] = [];
  for (let guard = 0; guard < 400; guard++) {
    const next = at.getTimeZoneTransition("next");
    if (!next || next.epochMilliseconds > toMs) break;
    const before = next.subtract({ nanoseconds: 1 }).offsetNanoseconds;
    const after = next.offsetNanoseconds;
    // Summer time: the offset grows (the rule of thumb calendar apps use).
    const kind = after > before ? "DAYLIGHT" : "STANDARD";
    const wall = Temporal.Instant.fromEpochNanoseconds(next.epochNanoseconds + BigInt(before)).toZonedDateTimeISO("UTC").toPlainDateTime();
    parts.push([`BEGIN:${kind}`, `DTSTART:${localStamp(wall)}`, `TZOFFSETFROM:${offsetText(before)}`, `TZOFFSETTO:${offsetText(after)}`, `END:${kind}`]);
    at = next;
  }
  if (!parts.length) {
    const offset = Temporal.Instant.fromEpochMilliseconds(fromMs).toZonedDateTimeISO(zone).offsetNanoseconds;
    parts.push(["BEGIN:STANDARD", "DTSTART:19700101T000000", `TZOFFSETFROM:${offsetText(offset)}`, `TZOFFSETTO:${offsetText(offset)}`, "END:STANDARD"]);
  }
  for (const part of parts) lines.push(...part);
  lines.push("END:VTIMEZONE");
  return lines;
}

const icsDay = (date: string) => date.replace(/-/g, "");
// RRULE and EXDATE of a series whose DTSTART is the local start in its zone.
// Month ends are clamped like lib/recurrence.ts (31 Jan → 28 Feb → 31 Mar).
export function rruleLines(rule: Recurrence, m: MeetingTime): string[] {
  const parts = [`FREQ=${rule.freq.toUpperCase()}`, `INTERVAL=${rule.interval}`];
  const first = Temporal.PlainDate.from(m.start_local.slice(0, 10));
  const day = (rule.freq === "monthly" || rule.freq === "yearly") && rule.day ? rule.day : first.day;
  if (rule.freq === "monthly" && day > 28) parts.push(`BYMONTHDAY=${[28, 29, 30, 31].filter((d) => d <= day).join(",")}`, "BYSETPOS=-1");
  if (rule.freq === "yearly" && first.month === 2 && day === 29) parts.push("BYMONTH=2", "BYMONTHDAY=28,29", "BYSETPOS=-1");
  if (rule.count) parts.push(`COUNT=${rule.count}`);
  // UNTIL in UTC: the end of the last day in the meeting's zone.
  // A date for whole days.
  if (rule.until) parts.push(m.all_day ? `UNTIL=${icsDay(rule.until)}` : `UNTIL=${isUtc(m.time_zone) ? `${icsDay(rule.until)}T235959Z` : utc(localToMs(`${rule.until}T23:59`, m.time_zone) + 59_000)}`);
  const lines = [`RRULE:${parts.join(";")}`];
  const time = m.start_local.slice(11, 16);
  for (const skipped of rule.exclude ?? []) lines.push(propOf(m)("EXDATE", localToMs(`${skipped}T${time}`, m.time_zone), m.time_zone));
  return lines;
}

const partstat = (a: IcsAttendee) => a.partstat ?? "NEEDS-ACTION";

export function buildIcs(input: IcsInput): string {
  const start = input.occurrence ?? localToMs(input.start_local, input.time_zone);
  const end = occurrenceEnd(input, start);
  const prop = propOf(input);
  const zoneTo = input.rrule && !input.occurrence ? Math.max(end, start + 5 * 366 * 86_400_000) : end;
  const lines = [
    "BEGIN:VCALENDAR",
    `PRODID:${input.prodId ?? "-//Flowplan//Meetings//EN"}`,
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${input.method}`,
    ...(isUtc(input.time_zone) || input.all_day ? [] : vtimezone(input.time_zone, start, zoneTo)),
    "BEGIN:VEVENT",
    `UID:${input.uid}`,
    `DTSTAMP:${utc(input.stamp)}`,
    `SEQUENCE:${input.sequence}`,
    prop("DTSTART", start, input.time_zone),
    prop("DTEND", end, input.time_zone),
  ];
  // One occurrence of a series: RECURRENCE-ID names it; otherwise the rule.
  if (input.occurrence !== undefined) lines.push(prop("RECURRENCE-ID", input.occurrence, input.time_zone));
  else if (input.rrule) lines.push(...rruleLines(input.rrule, input));
  lines.push(`SUMMARY:${icsText(input.title.slice(0, 300))}`);
  const description = [input.description?.trim(), input.url].filter(Boolean).join("\n\n");
  if (description) lines.push(`DESCRIPTION:${icsText(description.slice(0, 8000))}`);
  if (input.url) lines.push(`URL:${input.url.replace(/[\r\n]/g, "")}`);
  // The link is where the call is; a whole-day meeting has none.
  const place = input.location ?? (input.all_day ? undefined : input.url);
  if (place) lines.push(`LOCATION:${icsText(place)}`);
  lines.push(`ORGANIZER;CN=${paramText(input.organizer.name)}:${mailto(input.organizer.email)}`);
  for (const a of input.attendees)
    lines.push(`ATTENDEE;CN=${paramText(a.name || a.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=${partstat(a)};RSVP=${input.method === "REQUEST" ? "TRUE" : "FALSE"}:${mailto(a.email)}`);
  lines.push(`STATUS:${input.method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`, `TRANSP:${input.all_day ? "TRANSPARENT" : "OPAQUE"}`, "END:VEVENT", "END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
