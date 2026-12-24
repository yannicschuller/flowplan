import { randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { validZone } from "@/modules/shared/date-values";
import { compactDate, fold, icsText, unText } from "./ical-format";
import { expandRule, type Occurrence, type RuleStart } from "./ical-recurrence";
import { windowsZone } from "./windows-zones";

type Property = { name: string; params: Record<string, string>; value: string };
// "DTSTART;TZID="Europe/Berlin":20261006T080000" → name, params, value;
// quoted parameter values may contain ":" and ";".
function property(line: string): Property | null {
  let i = 0,
    quoted = false;
  const head: string[] = [];
  let current = "";
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    if (!quoted && (ch === ";" || ch === ":")) {
      head.push(current);
      current = "";
      if (ch === ":") break;
      continue;
    }
    current += ch;
  }
  if (i >= line.length) return null;
  const [name, ...rest] = head;
  const params: Record<string, string> = {};
  for (const p of rest) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}
const unfold = (ics: string) => ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);

export type IcsEvent = {
  uid: string;
  title: string;
  description: string;
  allDay: boolean;
  // All-day: dates with an inclusive end; timed: UTC to the minute ("2026-10-06T08:00Z").
  start: string;
  end: string;
  updated: string;
  cancelled: boolean;
  // A series (RRULE, RDATE) or one with changed occurrences (icsOccurrences expands it).
  recurring: boolean;
  // People invited (ATTENDEE with a mailto: address, not rooms or resources).
  attendees: { email: string; name: string }[];
  // Addresses that declined (PARTSTAT=DECLINED): it takes none of their time.
  declined: string[];
  // LOCATION as text, and the ORGANIZER's address ("" when none, #1035).
  location: string;
  organizer: string;
  // Its display name (CN, "" when none).
  organizerName: string;
  // CLASS:PRIVATE or CONFIDENTIAL: nothing but its time is anybody's business.
  confidential: boolean;
  // How the event shows in free/busy: "free" (TRANSP:TRANSPARENT or
  // X-MICROSOFT-CDO-BUSYSTATUS:FREE), "oof" (…BUSYSTATUS:OOF), else "busy".
  show: EventShow;
};
export type EventShow = "busy" | "free" | "oof";
// TRANSP and Outlook's X-MICROSOFT-CDO-BUSYSTATUS as one value; the Outlook
// status wins where both are given.
export function icsShow(transp: string | undefined, busyStatus: string | undefined): EventShow {
  const status = (busyStatus || "").trim().toUpperCase();
  if (status === "OOF") return "oof";
  if (status === "FREE") return "free";
  if (status === "BUSY" || status === "TENTATIVE") return "busy";
  return (transp || "").trim().toUpperCase() === "TRANSPARENT" ? "free" : "busy";
}
// The address of a mailto: value ("" for anything else), lower-case.
export const mailOf = (value: string) => (/^mailto:/i.test(value.trim()) ? value.trim().slice(7).trim().toLowerCase() : "");
// A parameter value: RFC 6868 (^^, ^', ^n) read back.
const unParam = (value: string) => value.replace(/\^(\^|'|n)/g, (_, c: string) => (c === "^" ? "^" : c === "'" ? '"' : "\n"));

const minute = (instant: Temporal.Instant) => `${instant.round({ smallestUnit: "minute", roundingMode: "floor" }).toString().slice(0, 16)}Z`;
// The IANA zone of a TZID: the name itself, the VTIMEZONE's X-LIC-LOCATION
// (Thunderbird, Outlook), Windows' own name (Exchange) or the end of a
// path-like id ("/mozilla.org/…/Europe/Berlin").
function zoneOf(tzid: string | undefined, locations: Map<string, string>, fallback: string) {
  if (!tzid) return fallback;
  if (validZone(tzid)) return tzid;
  const located = locations.get(tzid);
  if (located && validZone(located)) return located;
  const windows = windowsZone(tzid);
  if (windows && validZone(windows)) return windows;
  const parts = tzid.split("/").filter(Boolean);
  for (let n = Math.min(3, parts.length); n >= 1; n--) {
    const candidate = parts.slice(-n).join("/");
    if (validZone(candidate)) return candidate;
  }
  return fallback;
}
type When = { allDay: true; date: Temporal.PlainDate } | { allDay: false; instant: Temporal.Instant };
function when(p: Property | undefined, locations: Map<string, string>, zone: string): When | null {
  if (!p) return null;
  const value = p.value.trim();
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (date || p.params.VALUE === "DATE") {
    const d = /^(\d{4})(\d{2})(\d{2})/.exec(value);
    if (!d) return null;
    return { allDay: true, date: Temporal.PlainDate.from(`${d[1]}-${d[2]}-${d[3]}`) };
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i.exec(value);
  if (!t) return null;
  const local = `${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:${t[6]}`;
  if (t[7]) return { allDay: false, instant: Temporal.Instant.from(`${local}Z`) };
  // A TZID, or a floating time: in the calendar view's zone.
  return { allDay: false, instant: Temporal.PlainDateTime.from(local).toZonedDateTime(zoneOf(p.params.TZID, locations, zone)).toInstant() };
}
// "P1D", "PT1H30M", "-PT15M", "P2W".
function duration(value: string) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(value.trim());
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  return Temporal.Duration.from({
    days: sign * (Number(m[2] || 0) * 7 + Number(m[3] || 0)),
    hours: sign * Number(m[4] || 0),
    minutes: sign * Number(m[5] || 0),
    seconds: sign * Number(m[6] || 0),
  });
}
const stampOf = (p: Property | undefined) => {
  const t = p && /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i.exec(p.value.trim());
  return t ? `${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:${t[6]}Z` : "";
};

type Calendar = { events: Property[][]; locations: Map<string, string> };
function readCalendar(ics: string): Calendar {
  const locations = new Map<string, string>();
  const events: Property[][] = [];
  const stack: string[] = [];
  let tz = "";
  for (const line of unfold(ics)) {
    if (!line.trim()) continue;
    const p = property(line);
    if (!p) continue;
    if (p.name === "BEGIN") {
      stack.push(p.value.toUpperCase());
      if (stack.join("/") === "VCALENDAR/VEVENT") events.push([]);
      continue;
    }
    if (p.name === "END") {
      stack.pop();
      continue;
    }
    const path = stack.join("/");
    if (path === "VCALENDAR/VEVENT") events.at(-1)!.push(p);
    else if (path === "VCALENDAR/VTIMEZONE") {
      if (p.name === "TZID") tz = p.value;
      if (p.name === "X-LIC-LOCATION" && tz) locations.set(tz, p.value.trim());
    }
  }
  return { events, locations };
}
const isSeries = (cal: Calendar, master: Property[]) =>
  cal.events.length > 1 || master.some((p) => p.name === "RRULE" || p.name === "RDATE" || p.name === "RECURRENCE-ID");
const masterOf = (cal: Calendar) => cal.events.find((e) => !e.some((p) => p.name === "RECURRENCE-ID")) || cal.events[0];

// One VEVENT's content; `fallback`: the series' main event, for what an
// override leaves out.
function eventOf(props: Property[], cal: Calendar, zone: string, recurring: boolean, fallback?: Property[]): IcsEvent | null {
  const get = (name: string) => props.find((p) => p.name === name) || fallback?.find((p) => p.name === name);
  const own = (name: string) => props.find((p) => p.name === name);
  try {
    const start = when(own("DTSTART"), cal.locations, zone);
    if (!start) return null;
    let end = when(own("DTEND"), cal.locations, zone);
    const length = own("DURATION") ? duration(own("DURATION")!.value) : null;
    let startText: string, endText: string;
    if (start.allDay) {
      // All-day ends are exclusive in iCalendar; the database keeps the last day.
      let last = start.date;
      if (end?.allDay) last = end.date.subtract({ days: 1 });
      else if (!end && length) last = start.date.add({ days: Math.max(1, Math.round(length.total({ unit: "days", relativeTo: start.date }))) - 1 });
      if (Temporal.PlainDate.compare(last, start.date) < 0) last = start.date;
      startText = start.date.toString();
      endText = last.toString();
    } else {
      if (!end && length) end = { allDay: false, instant: start.instant.add({ seconds: Math.round(length.total({ unit: "seconds", relativeTo: start.instant.toZonedDateTimeISO("UTC") })) }) };
      // No length (or none that is positive): an hour, as the Google and
      // Microsoft adapters read it – a record's timed range cannot be empty.
      const last = end && !end.allDay && Temporal.Instant.compare(end.instant, start.instant) > 0 ? end.instant : start.instant.add({ hours: 1 });
      startText = minute(start.instant);
      endText = minute(last);
    }
    return {
      uid: get("UID")?.value.trim() || "",
      title: unText(get("SUMMARY")?.value || "").trim().slice(0, 500),
      description: unText(get("DESCRIPTION")?.value || ""),
      allDay: start.allDay,
      start: startText,
      end: endText,
      updated: stampOf(own("LAST-MODIFIED")) || stampOf(own("DTSTAMP")) || stampOf(fallback?.find((p) => p.name === "LAST-MODIFIED")) || new Date(0).toISOString(),
      cancelled: (own("STATUS")?.value || "").trim().toUpperCase() === "CANCELLED",
      recurring,
      attendees: (props.some((p) => p.name === "ATTENDEE") ? props : fallback || [])
        .filter((p) => p.name === "ATTENDEE" && /^mailto:/i.test(p.value.trim()) && !["RESOURCE", "ROOM"].includes((p.params.CUTYPE || "").toUpperCase()))
        .map((p) => ({ email: p.value.trim().slice(7).toLowerCase(), name: unParam(p.params.CN || "").slice(0, 200) }))
        .filter((a) => a.email.includes("@"))
        .slice(0, 200),
      declined: (props.some((p) => p.name === "ATTENDEE") ? props : fallback || [])
        .filter((p) => p.name === "ATTENDEE" && (p.params.PARTSTAT || "").toUpperCase() === "DECLINED")
        .map((p) => mailOf(p.value))
        .filter(Boolean),
      location: unText(get("LOCATION")?.value || ""),
      organizer: mailOf(get("ORGANIZER")?.value || ""),
      organizerName: unParam(get("ORGANIZER")?.params.CN || "").trim().slice(0, 200),
      confidential: ["PRIVATE", "CONFIDENTIAL"].includes((get("CLASS")?.value || "").trim().toUpperCase()),
      show: icsShow(get("TRANSP")?.value, get("X-MICROSOFT-CDO-BUSYSTATUS")?.value),
    };
  } catch {
    return null;
  }
}

// The event of an iCalendar object (for a series: its main event), or null
// when it has none (a task) or one this engine cannot read. Floating times
// are in `zone`.
export function parseIcsEvent(ics: string, zone: string): IcsEvent | null {
  const cal = readCalendar(ics);
  if (!cal.events.length) return null;
  const master = masterOf(cal);
  return eventOf(master, cal, zone, isSeries(cal, master));
}

/* Occurrences of a series */

// The id of an occurrence: its original start, "20261006T080000Z" or
// "20261006" (all-day) – as RECURRENCE-ID names it, in UTC.
export const ridOf = (w: When | Occurrence) =>
  w.allDay ? w.date.toString().replace(/-/g, "") : w.instant.round({ smallestUnit: "second", roundingMode: "floor" }).toString().replace(/[-:]/g, "").replace(/\.\d+/, "").slice(0, 15) + "Z";
export function ridStart(rid: string): Occurrence | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?$/.exec(rid);
  if (!m) return null;
  if (!m[4]) return { allDay: true, date: Temporal.PlainDate.from(`${m[1]}-${m[2]}-${m[3]}`) };
  return { allDay: false, instant: Temporal.Instant.from(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) };
}
// The dates of RDATE / EXDATE lines (several values per line; PERIOD values are left out).
function dateList(props: Property[], name: string, cal: Calendar, zone: string): When[] {
  return props
    .filter((p) => p.name === name && p.params.VALUE !== "PERIOD")
    .flatMap((p) => p.value.split(",").map((value) => when({ ...p, value: value.trim() }, cal.locations, zone)))
    .filter((w): w is When => !!w);
}

export type IcsOccurrence = IcsEvent & {
  // "" for a single event; the original start for an occurrence of a series.
  rid: string;
};
export type IcsWindow = { from: Temporal.Instant; to: Temporal.Instant };
// The events of an iCalendar object within a window: a single event as it
// is, a series as its occurrences (RRULE, RDATE, EXDATE and RECURRENCE-ID
// overrides; at most `max`). `unsupported` names a rule part this engine
// does not expand – then no occurrences are given.
export type IcsExpansion = { occurrences: IcsOccurrence[]; series: boolean; unsupported: string | null };
export const icsOccurrences = (ics: string, zone: string, window: IcsWindow, max = 500): IcsExpansion | null => occurrencesIn(readCalendar(ics), zone, window, max);
// A whole calendar in one text (an ICS feed): each event on its own – a
// series with its overrides by their UID. null: one that cannot be read.
export function feedOccurrences(ics: string, zone: string, window: IcsWindow, max = 500): (IcsExpansion | null)[] {
  const cal = readCalendar(ics);
  const groups: Property[][][] = [];
  const overrides = new Map<string, Property[][]>();
  const known = new Map<string, Property[][]>();
  const uidOf = (event: Property[]) => event.find((p) => p.name === "UID")?.value.trim() || "";
  for (const event of cal.events) {
    const uid = uidOf(event);
    if (uid && event.some((p) => p.name === "RECURRENCE-ID")) {
      overrides.set(uid, [...(overrides.get(uid) ?? []), event]);
      continue;
    }
    // Some exports list every date under one UID: each is an event.
    const group = [event];
    groups.push(group);
    if (uid && (!known.has(uid) || event.some((p) => p.name === "RRULE"))) known.set(uid, group);
  }
  for (const [uid, events] of overrides) {
    const group = known.get(uid);
    if (group) group.push(...events);
    else groups.push(events);
  }
  return groups.map((events) => occurrencesIn({ events, locations: cal.locations }, zone, window, max));
}
function occurrencesIn(cal: Calendar, zone: string, window: IcsWindow, max: number): IcsExpansion | null {
  if (!cal.events.length) return null;
  const master = masterOf(cal);
  const series = isSeries(cal, master);
  if (!series) {
    const event = eventOf(master, cal, zone, false);
    return event ? { occurrences: [{ ...event, rid: "" }], series, unsupported: null } : null;
  }
  const base = master.some((p) => p.name === "RECURRENCE-ID") ? null : eventOf(master, cal, zone, true);
  let start: When | null = null;
  try {
    start = base ? when(master.find((p) => p.name === "DTSTART"), cal.locations, zone) : null;
  } catch {
    start = null;
  }
  if (master.some((p) => p.name === "EXRULE")) return { occurrences: [], series, unsupported: "EXRULE" };
  const rules = master.filter((p) => p.name === "RRULE");
  if (rules.length > 1) return { occurrences: [], series, unsupported: "RRULE twice" };
  const startProp = master.find((p) => p.name === "DTSTART");
  // Occurrences reaching into the window from before it.
  const length =
    base && start
      ? start.allDay
        ? Temporal.PlainDate.from(base.start).until(Temporal.PlainDate.from(base.end))
        : Temporal.Instant.from(`${base.start.slice(0, 16)}:00Z`).until(Temporal.Instant.from(`${base.end.slice(0, 16)}:00Z`))
      : null;
  const starts = new Map<string, Occurrence>();
  if (base && start && startProp && length) {
    const from: Occurrence = start.allDay
      ? { allDay: true, date: window.from.toZonedDateTimeISO("UTC").toPlainDate().subtract({ days: length.days + 1 }) }
      : { allDay: false, instant: window.from.subtract({ milliseconds: length.total({ unit: "milliseconds" }) }) };
    const to: Occurrence = start.allDay ? { allDay: true, date: window.to.toZonedDateTimeISO("UTC").toPlainDate() } : { allDay: false, instant: window.to };
    if (rules.length) {
      const ruleStart: RuleStart = start.allDay
        ? { allDay: true, date: start.date }
        : {
            allDay: false,
            zone: /Z$/i.test(startProp.value.trim()) ? "UTC" : zoneOf(startProp.params.TZID, cal.locations, zone),
            dateTime: Temporal.PlainDateTime.from(startProp.value.trim().replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2}).*$/, "$1-$2-$3T$4:$5:$6")),
          };
      const expansion = expandRule(rules[0].value, ruleStart, from, to, max);
      if (expansion.unsupported) return { occurrences: [], series, unsupported: expansion.unsupported };
      for (const o of expansion.starts) starts.set(ridOf(o), o);
    } else {
      const first: Occurrence = start.allDay ? { allDay: true, date: start.date } : { allDay: false, instant: start.instant };
      starts.set(ridOf(first), first);
    }
    for (const extra of dateList(master, "RDATE", cal, zone)) if (extra.allDay === start.allDay) starts.set(ridOf(extra), extra);
    for (const gone of dateList(master, "EXDATE", cal, zone)) starts.delete(ridOf(gone));
  }
  // Overrides replace their occurrence (and may move one into the window).
  const overrides = new Map<string, Property[]>();
  for (const props of cal.events) {
    const rid = props.find((p) => p.name === "RECURRENCE-ID");
    if (!rid) continue;
    try {
      const w = when(rid, cal.locations, zone);
      if (w) overrides.set(ridOf(w), props);
    } catch {}
  }
  const inWindow = (e: IcsEvent) =>
    e.allDay
      ? e.end >= window.from.toZonedDateTimeISO("UTC").toPlainDate().toString() && e.start <= window.to.toZonedDateTimeISO("UTC").toPlainDate().toString()
      : Date.parse(e.end) >= window.from.epochMilliseconds && Date.parse(e.start) <= window.to.epochMilliseconds;
  const out: IcsOccurrence[] = [];
  for (const [rid, o] of starts) {
    if (overrides.has(rid) || !base || !length) continue;
    let event: IcsEvent;
    if (o.allDay) event = { ...base, start: o.date.toString(), end: o.date.add(length).toString() };
    else event = { ...base, start: minute(o.instant), end: minute(o.instant.add(length)) };
    if (inWindow(event)) out.push({ ...event, rid });
  }
  for (const [rid, props] of overrides) {
    // An override of a date EXDATE removed stays removed.
    if (base && start && !starts.has(rid) && dateList(master, "EXDATE", cal, zone).some((w) => ridOf(w) === rid)) continue;
    const event = eventOf(props, cal, zone, true, base ? master : undefined);
    if (event && inWindow(event)) out.push({ ...event, rid });
  }
  out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return { occurrences: out.slice(0, max), series, unsupported: null };
}

// `location`, `guests`: written only when set (#1035) – undefined leaves
// the event's own LOCATION and ATTENDEEs as they are. `organizer`: the
// calendar account (its address and the addresses it is known by); without
// it no ORGANIZER is written and attendees get no RSVP. `retired`: addresses
// Flowplan sent before and no longer has – the only attendees removed.
export type IcsGuest = { email: string; name: string };
export type IcsOrganizer = { email: string; name: string; self: string[] };
export type IcsContent = {
  title: string;
  description: string;
  allDay: boolean;
  start: string;
  end: string;
  location?: string;
  guests?: IcsGuest[];
  organizer?: IcsOrganizer | null;
  retired?: string[];
};
// A parameter value (CN): always quoted, RFC 6868 for ^, " and line breaks,
// no other control characters.
const paramText = (value: string) => `"${value.replace(new RegExp(String.raw`[\x00-\x09\x0b-\x1f\x7f]`, "g"), "").replace(/\^/g, "^^").replace(/"/g, "^'").replace(/\r?\n/g, "^n")}"`;
const organizerLine = (o: IcsOrganizer) => `ORGANIZER${o.name ? `;CN=${paramText(o.name)}` : ""}:mailto:${o.email}`;
// A new attendee: invited, not answered yet; RSVP only with an organizer
// (RFC 6638: the server schedules for the organizer's account only).
const attendeeLine = (g: IcsGuest, rsvp: boolean) =>
  `ATTENDEE${g.name ? `;CN=${paramText(g.name)}` : ""};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION${rsvp ? ";RSVP=TRUE" : ""}:mailto:${g.email}`;
const locationLine = (location: string) => `LOCATION:${icsText(location)}`;
function newExtras(event: IcsContent) {
  const lines = event.location ? [locationLine(event.location)] : [];
  if (event.guests?.length) {
    if (event.organizer?.email) lines.push(organizerLine(event.organizer));
    lines.push(...event.guests.map((g) => attendeeLine(g, !!event.organizer?.email)));
  }
  return lines;
}
const compactUtc = (value: string) => `${value.slice(0, 16).replace(/[-:]/g, "")}00Z`;
const nowUtc = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
function timeLines(event: IcsContent) {
  if (event.allDay)
    return [
      `DTSTART;VALUE=DATE:${compactDate(event.start)}`,
      `DTEND;VALUE=DATE:${compactDate(Temporal.PlainDate.from(event.end.slice(0, 10)).add({ days: 1 }).toString())}`,
    ];
  return [`DTSTART:${compactUtc(event.start)}`, `DTEND:${compactUtc(event.end)}`];
}

// A new event: times in UTC (no VTIMEZONE needed), the record's id and link.
export function newIcsEvent(event: IcsContent, extra: { uid?: string; link: string; rowId: string }) {
  const stamp = nowUtc();
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Flowplan//Calendar sync//EN",
    "BEGIN:VEVENT",
    `UID:${extra.uid || randomUUID()}`,
    `DTSTAMP:${stamp}`,
    `LAST-MODIFIED:${stamp}`,
    ...timeLines(event),
    `SUMMARY:${icsText(event.title)}`,
    `DESCRIPTION:${icsText(event.description)}`,
    ...newExtras(event),
    `URL:${extra.link}`,
    `X-FLOWPLAN-ROW:${extra.rowId}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

// Writing into an existing object: its lines with the top-level VEVENT
// each belongs to (-1: none) and whether it is a property of that VEVENT
// itself (not of a VALARM inside it).
type Scanned = { text: string; p: Property | null; event: number; own: boolean; begin: boolean; end: boolean };
function scan(ics: string) {
  const out: Scanned[] = [];
  const stack: string[] = [];
  let event = -1,
    count = 0;
  for (const text of unfold(ics)) {
    if (!text.length) continue;
    const p = property(text);
    if (p?.name === "BEGIN") {
      stack.push(p.value.toUpperCase());
      const top = stack.join("/") === "VCALENDAR/VEVENT";
      if (top) event = count++;
      out.push({ text, p, event: stack.length >= 2 && stack[1] === "VEVENT" ? event : -1, own: false, begin: top, end: false });
      continue;
    }
    if (p?.name === "END") {
      const top = stack.join("/") === "VCALENDAR/VEVENT";
      out.push({ text, p, event: stack.length >= 2 && stack[1] === "VEVENT" ? event : -1, own: false, begin: false, end: top });
      stack.pop();
      continue;
    }
    const inEvent = stack.length >= 2 && stack[1] === "VEVENT";
    out.push({ text, p, event: inEvent ? event : -1, own: inEvent && stack.length === 2, begin: false, end: false });
  }
  return out;
}
const join = (lines: string[]) => lines.map(fold).join("\r\n") + "\r\n";
// The top-level VEVENTs: index → its RECURRENCE-ID as an occurrence id ("" for the main one).
function eventIds(lines: Scanned[], ics: string, zone: string) {
  const cal = readCalendar(ics);
  const ids = new Map<number, string>();
  for (const l of lines) if (l.begin) ids.set(l.event, "");
  for (const l of lines)
    if (l.own && l.p?.name === "RECURRENCE-ID") {
      try {
        const w = when(l.p, cal.locations, zone);
        ids.set(l.event, w ? ridOf(w) : "?");
      } catch {
        ids.set(l.event, "?");
      }
    }
  return ids;
}
const contentLines = (event: IcsContent, sequence: number) => {
  const stamp = nowUtc();
  return [...timeLines(event), `SUMMARY:${icsText(event.title)}`, `DESCRIPTION:${icsText(event.description)}`, `DTSTAMP:${stamp}`, `LAST-MODIFIED:${stamp}`, `SEQUENCE:${sequence + 1}`];
};
// A date of the series written the way its DTSTART is (RECURRENCE-ID, EXDATE):
// a date, UTC, the same TZID, or floating in `zone`.
function likeStart(name: string, startProp: Property, rid: string, ics: string, zone: string) {
  const o = ridStart(rid)!;
  if (o.allDay) return `${name};VALUE=DATE:${rid}`;
  const value = startProp.value.trim();
  if (/Z$/i.test(value)) return `${name}:${rid}`;
  const tzid = startProp.params.TZID;
  const local = o.instant
    .toZonedDateTimeISO(zoneOf(tzid, readCalendar(ics).locations, zone))
    .toPlainDateTime()
    .toString()
    .replace(/[-:]/g, "")
    .slice(0, 15);
  return tzid ? `${name};TZID=${/[;:,]/.test(tzid) ? `"${tzid}"` : tzid}:${local}` : `${name}:${local}`;
}

// A change of an existing event: title, description and times of its main
// VEVENT – or, with `rid`, of that occurrence of the series (its override,
// written when there is none) – are replaced; everything else (alarms,
// attendees, location, categories, the repeat rule, other occurrences)
// stays as it is.
// Location and attendees of a changed VEVENT (#1035), from its own lines:
// which go and which come. An event another account organizes keeps its
// attendees (only its organizer may change them); attendees added in the
// calendar stay; one goes only when Flowplan sent it and no longer has it.
function extrasPatch(own: Scanned[], event: IcsContent) {
  const drop = new Set<Scanned>();
  const add: string[] = [];
  if (event.location !== undefined) {
    for (const l of own) if (l.p?.name === "LOCATION") drop.add(l);
    if (event.location) add.push(locationLine(event.location));
  }
  if (event.guests) {
    const organizer = own.find((l) => l.p?.name === "ORGANIZER");
    const self = new Set([event.organizer?.email || "", ...(event.organizer?.self || [])].filter(Boolean).map((a) => a.toLowerCase()));
    if (organizer && !self.has(mailOf(organizer.p!.value))) return { drop, add };
    const wanted = new Map(event.guests.map((g) => [g.email, g]));
    const retired = new Set(event.retired || []);
    const present = new Set<string>();
    let remaining = 0,
      removed = 0;
    for (const l of own) {
      if (l.p?.name !== "ATTENDEE") continue;
      const email = mailOf(l.p.value);
      if (email && retired.has(email) && !wanted.has(email)) {
        drop.add(l);
        removed++;
        continue;
      }
      if (email) present.add(email);
      remaining++;
    }
    const fresh = [...wanted.values()].filter((g) => !present.has(g.email) && !self.has(g.email));
    if (fresh.length && !organizer && event.organizer?.email) add.push(organizerLine(event.organizer));
    add.push(...fresh.map((g) => attendeeLine(g, !!event.organizer?.email)));
    // Nobody left to invite: no longer a meeting of the account's.
    if (organizer && removed && !remaining && !fresh.length) drop.add(organizer);
  }
  return { drop, add };
}
const REPLACED = new Set(["SUMMARY", "DESCRIPTION", "DTSTART", "DTEND", "DURATION", "DTSTAMP", "LAST-MODIFIED", "SEQUENCE", "X-ALT-DESC"]);
// Not carried from the main event into a new override.
const SERIES_ONLY = new Set([...REPLACED, "RRULE", "RDATE", "EXDATE", "EXRULE", "RECURRENCE-ID"]);
export function patchIcsEvent(ics: string, event: IcsContent, rid = "", zone = "UTC") {
  const lines = scan(ics);
  const ids = eventIds(lines, ics, zone);
  const target = [...ids].find(([, id]) => id === rid)?.[0];
  const master = [...ids].find(([, id]) => id === "")?.[0];
  if (target === undefined) {
    if (!rid || master === undefined) throw new Error("No VEVENT to change.");
    // A new override: the main event's other properties and alarms, the
    // occurrence's own times and texts.
    const main = lines.filter((l) => l.event === master);
    const startProp = main.find((l) => l.own && l.p?.name === "DTSTART")?.p;
    if (!startProp) throw new Error("No DTSTART.");
    const kept = main.filter((l) => !l.begin && !l.end && !(l.own && l.p && SERIES_ONLY.has(l.p.name)));
    const extras = extrasPatch(kept.filter((l) => l.own), event);
    const body = kept.filter((l) => !extras.drop.has(l)).map((l) => l.text);
    const sequence = Number(main.find((l) => l.own && l.p?.name === "SEQUENCE")?.p?.value) || 0;
    const block = ["BEGIN:VEVENT", likeStart("RECURRENCE-ID", startProp, rid, ics, zone), ...body, ...contentLines(event, sequence), ...extras.add, "END:VEVENT"];
    const out = lines.map((l) => l.text);
    const close = out.map((t) => t.toUpperCase()).lastIndexOf("END:VCALENDAR");
    out.splice(close < 0 ? out.length : close, 0, ...block);
    return join(out);
  }
  const out: string[] = [];
  let sequence = 0;
  const extras = extrasPatch(lines.filter((l) => l.event === target && l.own), event);
  for (const l of lines) {
    if (l.event === target && l.own && l.p && REPLACED.has(l.p.name)) {
      if (l.p.name === "SEQUENCE") sequence = Number(l.p.value) || 0;
      continue;
    }
    if (extras.drop.has(l)) continue;
    if (l.event === target && l.end) out.push(...contentLines(event, sequence), ...extras.add);
    out.push(l.text);
  }
  return join(out);
}

// An occurrence of a series removed: an EXDATE on the main event, and its
// override (if any) gone.
export function excludeIcsOccurrence(ics: string, rid: string, zone = "UTC") {
  const lines = scan(ics);
  const ids = eventIds(lines, ics, zone);
  const master = [...ids].find(([, id]) => id === "")?.[0];
  const drop = new Set([...ids].filter(([, id]) => id === rid).map(([index]) => index));
  const out: string[] = [];
  const startProp = master === undefined ? null : lines.find((l) => l.event === master && l.own && l.p?.name === "DTSTART")?.p;
  for (const l of lines) {
    if (l.event >= 0 && drop.has(l.event)) continue;
    if (master !== undefined && l.event === master && l.end && startProp) out.push(likeStart("EXDATE", startProp, rid, ics, zone));
    out.push(l.text);
  }
  return join(out);
}
