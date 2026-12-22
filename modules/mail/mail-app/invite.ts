// Calendar invitations in mail (docs/specs/mail.md "Organising"): an .ics
// attachment or a text/calendar part (RFC 5545, iTIP RFC 5546) shown as a
// card, and "In Kalender übernehmen" as a record of a Flowplan database
// with a calendar (row.create with the view's date properties, as the
// calendar sync writes them: all-day as dates with an inclusive end, timed
// as UTC to the minute, "2027-01-14T09:00Z"). The server's iCalendar reader
// (modules/calendar/caldav-client.ts) runs on Node only; this one reads the one event an
// invitation carries, in the browser, where the mail is. Pure (the zone is
// passed in), for tests/mail-organise.test.ts.

export type Invite = {
  method: string;
  uid: string;
  title: string;
  location: string;
  description: string;
  organizer: { name: string; email: string } | null;
  // The people invited (ATTENDEE with a mailto: address; rooms and other
  // resources left out), lower-case addresses, at most MAX_ATTENDEES.
  attendees: { name: string; email: string }[];
  allDay: boolean;
  // All-day: "2027-01-14" (end inclusive); timed: "2027-01-14T09:00Z".
  start: string;
  end: string;
  recurring: boolean;
  cancelled: boolean;
};

type Prop = { name: string; params: Record<string, string>; value: string };

const unfold = (ics: string) => ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
const unText = (s: string) => s.replace(/\\([nN,;\\])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

function prop(line: string): Prop | null {
  // NAME;PARAM=a;PARAM="b:c":value – a colon inside quotes is no separator.
  let quoted = false,
    i = 0;
  for (; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) break;
  }
  if (i >= line.length) return null;
  const [name, ...rest] = line.slice(0, i).split(";");
  const params: Record<string, string> = {};
  for (const p of rest) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

// The offset of an IANA zone at an instant, in ms (Intl only).
function zoneOffset(ms: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second")) - Math.floor(ms / 1000) * 1000;
}
const validZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};
// A wall time in a zone as an instant (the first of two at a turn of the clock).
function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, zone: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let at = guess - zoneOffset(guess, zone);
  at = guess - zoneOffset(at, zone);
  return at;
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const isoMinute = (ms: number) => `${isoDate(ms)}T${pad(new Date(ms).getUTCHours())}:${pad(new Date(ms).getUTCMinutes())}Z`;

type When = { allDay: true; date: string } | { allDay: false; ms: number };
function when(p: Prop | undefined, zone: string): When | null {
  if (!p) return null;
  const v = p.value.trim();
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (date || p.params.VALUE === "DATE") {
    if (!date) return null;
    return { allDay: true, date: `${date[1]}-${date[2]}-${date[3]}` };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number);
  if (m[7]) return { allDay: false, ms: Date.UTC(y, mo - 1, d, h, mi) };
  // TZID: an IANA name; anything else (Outlook's "W. Europe Standard Time")
  // and floating times are read in the person's own zone.
  const tz = p.params.TZID && validZone(p.params.TZID) ? p.params.TZID : zone;
  return { allDay: false, ms: zonedToUtc(y, mo, d, h, mi, tz) };
}

// "PT1H30M", "P1D", "P1W" in ms (no months or years: RFC 5545 has none).
function durationMs(value: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m) return null;
  const [w, d, h, mi, s] = [m[2], m[3], m[4], m[5], m[6]].map((x) => Number(x || 0));
  const ms = ((((w * 7 + d) * 24 + h) * 60 + mi) * 60 + s) * 1000;
  return m[1] === "-" ? -ms : ms;
}

export const MAX_ATTENDEES = 100;
// "mailto:Lena@x.test" → "lena@x.test"; anything else → "".
const mailto = (value: string) => {
  const v = value.trim();
  return /^mailto:/i.test(v) ? v.slice(7).trim().toLowerCase().slice(0, 320) : "";
};

const addDays = (date: string, days: number) => isoDate(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000);

// The first event of an invitation, or null (no event, or one this reader
// cannot place in time). `zone`: the person's time zone, for floating times.
export function parseInvite(ics: string, zone: string): Invite | null {
  if (ics.length > 512 * 1024 || !/BEGIN:VCALENDAR/i.test(ics)) return null;
  let method = "";
  let event: Prop[] | null = null;
  let depth: string[] = [];
  for (const line of unfold(ics)) {
    const p = prop(line);
    if (!p) continue;
    if (p.name === "BEGIN") {
      depth.push(p.value.toUpperCase());
      if (p.value.toUpperCase() === "VEVENT" && depth.length === 2 && !event) event = [];
      continue;
    }
    if (p.name === "END") {
      if (p.value.toUpperCase() === "VEVENT" && event && depth.length === 2) {
        depth = depth.slice(0, -1);
        break;
      }
      depth = depth.slice(0, -1);
      continue;
    }
    if (depth.length === 1 && p.name === "METHOD") method = p.value.trim().toUpperCase();
    else if (event && depth.length === 2) event.push(p);
  }
  if (!event) return null;
  const get = (name: string) => event!.find((p) => p.name === name);
  const start = when(get("DTSTART"), zone);
  if (!start) return null;
  const endProp = when(get("DTEND"), zone);
  const duration = get("DURATION") ? durationMs(get("DURATION")!.value) : null;
  let startText: string, endText: string;
  if (start.allDay) {
    startText = start.date;
    // DTEND of an all-day event is exclusive.
    const exclusive = endProp?.allDay ? endProp.date : duration ? addDays(start.date, Math.max(1, Math.round(duration / 86_400_000))) : addDays(start.date, 1);
    endText = exclusive > start.date ? addDays(exclusive, -1) : start.date;
  } else {
    const endMs = endProp && !endProp.allDay ? endProp.ms : duration !== null ? start.ms + duration : start.ms;
    startText = isoMinute(start.ms);
    endText = isoMinute(Math.max(endMs, start.ms));
  }
  const organizer = get("ORGANIZER");
  const email = organizer ? mailto(organizer.value) : "";
  const attendees: Invite["attendees"] = [];
  for (const p of event) {
    if (p.name !== "ATTENDEE" || attendees.length >= MAX_ATTENDEES) continue;
    const address = mailto(p.value);
    const kind = (p.params.CUTYPE ?? "").toUpperCase();
    if (!address || kind === "ROOM" || kind === "RESOURCE" || attendees.some((a) => a.email === address)) continue;
    attendees.push({ name: (p.params.CN ?? "").slice(0, 200), email: address });
  }
  return {
    method,
    uid: (get("UID")?.value ?? "").trim().slice(0, 500),
    title: unText(get("SUMMARY")?.value ?? "").trim().slice(0, 500),
    location: unText(get("LOCATION")?.value ?? "").trim().slice(0, 500),
    description: unText(get("DESCRIPTION")?.value ?? "").trim().slice(0, 4000),
    organizer: organizer ? { name: (organizer.params.CN ?? "").slice(0, 200), email } : null,
    attendees,
    allDay: start.allDay,
    start: startText,
    end: endText,
    recurring: !!(get("RRULE") || get("RDATE")),
    cancelled: method === "CANCEL" || (get("STATUS")?.value ?? "").trim().toUpperCase() === "CANCELLED",
  };
}

// The day of a timed value in a zone ("2027-01-14T23:30Z" in Berlin →
// "2027-01-15"), for a date property without time.
export function dayIn(value: string, zone: string): string {
  if (!value.includes("T")) return value;
  const ms = Date.parse(value.replace(/Z$/, ":00Z"));
  if (Number.isNaN(ms)) return value.slice(0, 10);
  return isoDate(ms + zoneOffset(ms, validZone(zone) ? zone : "UTC"));
}

// The cells of a new record for the invitation: the title property, the
// view's start and (when it has one) end property. A property without time
// takes the day only (in the person's zone).
export function inviteCells(
  invite: Pick<Invite, "title" | "start" | "end" | "allDay">,
  fields: { title: string; start: { id: string; noTime?: boolean }; end?: { id: string; noTime?: boolean } | null },
  zone: string,
  fallbackTitle: string,
): Record<string, string> {
  const value = (v: string, field: { noTime?: boolean }) => (field.noTime || invite.allDay ? dayIn(v, zone) : v);
  const cells = new Map([[fields.title, invite.title || fallbackTitle]]);
  cells.set(fields.start.id, value(invite.start, fields.start));
  if (fields.end && invite.end !== invite.start) cells.set(fields.end.id, value(invite.end, fields.end));
  return Object.fromEntries(cells);
}

// An attachment that is an invitation: text/calendar or a .ics file.
export const isInvitePart = (part: { mimeType: string; filename: string | null }) => /^text\/calendar\b/i.test(part.mimeType) || /\.ics$/i.test(part.filename ?? "");
