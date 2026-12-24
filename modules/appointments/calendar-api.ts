// What booking pages (#1666) ask of a person's connected calendars – the
// connections, tokens and guarded requests are those of the calendar sync
// (modules/calendar/calendar-sync.ts):
//   calendarsOf   the account's calendars, also those only read
//   busyIn        when some of them are busy: start and end, nothing else
//   enterEvent, changeEvent, removeEvent, eventTime   one booking's event
// Google is asked for free/busy times and never for events. Microsoft and
// CalDAV answer with events: only the fields that say when are asked for,
// and only the times leave this file.
// With conn.quick set somebody is waiting: no retries, short timeouts.
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import {
  GOOGLE,
  GRAPH,
  accessToken,
  addDays,
  caldavAddresses,
  call,
  describe,
  failed,
  googleEvents,
  graphInstant,
  graphLink,
  graphShow,
  graphTime,
  minute,
  withDav,
} from "@/modules/calendar/calendar-sync";
import { allows, caldavSecret, davCalendar, type ConnectionRow } from "@/modules/calendar/calendar-mappings";
import { DavChanged, DavFailed, canonicalUrl } from "@/modules/calendar/caldav-client";
import { icsOccurrences, newIcsEvent, patchIcsEvent } from "@/modules/calendar/ical-event";
import { mergeBlocks } from "@/modules/scheduling/freebusy";
import { dayStart, type Span } from "./slots";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const unreadable = (): never => {
  throw new HttpError(502, "Der Kalenderanbieter meldet einen Fehler.", { service: "calendar" });
};
// Whole days, `last` included, in the person's zone.
const days = (first: string, last: string, zone: string): Span => [dayStart(Temporal.PlainDate.from(first.slice(0, 10)), zone), dayStart(Temporal.PlainDate.from(last.slice(0, 10)).add({ days: 1 }), zone)];

// ---- The account's calendars ----

// `writable`: bookings may be entered there, once the account allows it.
export type AccountCalendar = { id: string; name: string; writable: boolean };
const googleCalendars = z.array(z.object({ id: z.string(), summary: z.string().nullish(), summaryOverride: z.string().nullish(), accessRole: z.string().nullish() }));
const graphCalendars = z.array(z.object({ id: z.string(), name: z.string().nullish(), canEdit: z.boolean().nullish() }));
export async function calendarsOf(conn: ConnectionRow): Promise<AccountCalendar[]> {
  if (conn.provider === "google") {
    const answer = await call(conn, "GET", `${GOOGLE}/users/me/calendarList?maxResults=250&fields=items(id,summary,summaryOverride,accessRole)`);
    if (answer.status !== 200) failed(answer, "calendar list");
    // Entering is only asked for the person's own calendars; an account
    // that syncs may write to shared ones as well.
    const roles = allows(conn, "sync") ? ["owner", "writer"] : ["owner"];
    return googleCalendars.parse(answer.data?.items ?? []).map((c) => ({ id: c.id, name: c.summaryOverride || c.summary || c.id, writable: roles.includes(c.accessRole ?? "") }));
  }
  if (conn.provider === "microsoft") {
    const answer = await call(conn, "GET", `${GRAPH}/me/calendars?$select=id,name,canEdit&$top=100`);
    if (answer.status !== 200) failed(answer, "calendar list");
    return graphCalendars.parse(answer.data?.value ?? []).map((c) => ({ id: c.id, name: c.name || c.id, writable: c.canEdit !== false }));
  }
  return await withDav(conn, async (client, secret) => (await client.calendars(secret.home)).map((c) => ({ id: c.url, name: c.name, writable: c.writable })));
}

// ---- When they are busy ----

// Per calendar its busy times in [from, to), or the error that kept it from
// answering. `zone`: where whole days and times without a zone are.
export async function busyIn(conn: ConnectionRow, calendarIds: string[], from: number, to: number, zone: string): Promise<Map<string, Span[] | Error>> {
  const out = new Map<string, Span[] | Error>();
  // One token for the requests that follow side by side.
  if (conn.provider !== "caldav") await accessToken(conn);
  if (conn.provider === "google") {
    const parts = await googleBusy(conn, calendarIds, from, to);
    for (const id of calendarIds) out.set(id, parts.get(id) ?? new Error("No answer for this calendar"));
  } else
    await Promise.all(
      calendarIds.map(async (id) => {
        try {
          out.set(id, conn.provider === "microsoft" ? await graphBusy(conn, id, from, to, zone) : await davBusy(conn, id, from, to, zone));
        } catch (error) {
          out.set(id, error instanceof Error ? error : new Error(String(error)));
        }
      }),
    );
  for (const [id, found] of out) if (!(found instanceof Error)) out.set(id, mergeBlocks(found, from, to));
  return out;
}

// Google answers for about three months and 50 calendars at a time.
const GOOGLE_SPAN = 60 * DAY;
const googleFree = z.record(
  z.string(),
  z.object({ busy: z.array(z.object({ start: z.string(), end: z.string() })).nullish(), errors: z.array(z.object({ reason: z.string().nullish() })).nullish() }),
);
async function googleBusy(conn: ConnectionRow, ids: string[], from: number, to: number) {
  const out = new Map<string, Span[] | Error>();
  const asked: { ids: string[]; from: number; to: number }[] = [];
  for (let at = from; at < to; at += GOOGLE_SPAN) for (let i = 0; i < ids.length; i += 50) asked.push({ ids: ids.slice(i, i + 50), from: at, to: Math.min(to, at + GOOGLE_SPAN) });
  const answers = await Promise.all(asked.map((a) => call(conn, "POST", `${GOOGLE}/freeBusy`, { timeMin: iso(a.from), timeMax: iso(a.to), items: a.ids.map((id) => ({ id })) })));
  answers.forEach((answer, i) => {
    if (answer.status !== 200) failed(answer, "free/busy");
    const calendars = googleFree.parse(answer.data?.calendars ?? {});
    for (const id of asked[i].ids) {
      const found = calendars[id];
      const before = out.get(id);
      if (before instanceof Error) continue;
      if (!found || found.errors?.length) out.set(id, new Error(`Free/busy: ${String(found?.errors?.[0]?.reason ?? "no answer").slice(0, 60)}`));
      else out.set(id, [...(before ?? []), ...(found.busy ?? []).map((b): Span => [Date.parse(b.start), Date.parse(b.end)])]);
    }
  });
  return out;
}

const GRAPH_TIMES = { prefer: 'outlook.timezone="UTC", odata.maxpagesize=500' };
const graphEventTimes = z.object({
  start: graphTime.nullish(),
  end: graphTime.nullish(),
  showAs: z.string().nullish(),
  isCancelled: z.boolean().nullish(),
  isAllDay: z.boolean().nullish(),
  responseStatus: z.object({ response: z.string().nullish() }).nullish(),
});
async function graphBusy(conn: ConnectionRow, id: string, from: number, to: number, zone: string) {
  const out: Span[] = [];
  // Whole days are at midnight UTC there: a day more on both sides, the
  // caller cuts it off.
  let url: string | null =
    `${GRAPH}/me/calendars/${encodeURIComponent(id)}/calendarView?startDateTime=${encodeURIComponent(iso(from - DAY))}&endDateTime=${encodeURIComponent(iso(to + DAY))}&$select=start,end,showAs,isCancelled,isAllDay,responseStatus`;
  for (let page = 0; url; page++) {
    // Never half an answer: the rest could be busy.
    if (page >= 40) return unreadable();
    const answer: Awaited<ReturnType<typeof call>> = await call(conn, "GET", url, undefined, GRAPH_TIMES);
    if (answer.status !== 200) failed(answer, "busy times");
    for (const e of z.array(graphEventTimes).parse(answer.data?.value ?? [])) {
      if (!e.start || !e.end || e.isCancelled || graphShow(e.showAs) === "free" || e.responseStatus?.response === "declined") continue;
      if (e.isAllDay) out.push(days(e.start.dateTime, addDays(e.end.dateTime, -1), zone));
      else out.push([graphInstant(e.start).epochMilliseconds, graphInstant(e.end).epochMilliseconds]);
    }
    url = graphLink(answer.data?.["@odata.nextLink"]);
  }
  return out;
}

const davTime = (ms: number) => `${iso(ms).slice(0, 19).replace(/[-:]/g, "")}Z`;
// More occurrences than this in one series: not listed one by one.
const MAX_OCCURRENCES = 5000;
async function davBusy(conn: ConnectionRow, id: string, from: number, to: number, zone: string) {
  const own = new Set(conn.quick ? (caldavSecret(conn).addresses ?? []) : await caldavAddresses(conn));
  return await withDav(conn, async (client, secret) => {
    const username = secret.username.trim().toLowerCase();
    if (username.includes("@")) own.add(username);
    const calendar = davCalendar(secret, id);
    // The server compares times without a zone in its own: a day more.
    const found = await client.queryTimes(calendar, davTime(from - DAY), davTime(to + DAY));
    const missing = [...found].filter(([, v]) => v.etag && !v.ics).map(([url]) => url);
    if (missing.length) for (const [url, value] of await client.multiget(calendar, missing, true)) found.set(url, value);
    const out: Span[] = [];
    let unknown: string[] = [];
    const window = { from: Temporal.Instant.fromEpochMilliseconds(from - DAY), to: Temporal.Instant.fromEpochMilliseconds(to + DAY) };
    for (const [url, { ics }] of found) {
      if (!ics) continue;
      const parsed = icsOccurrences(ics, zone, window, MAX_OCCURRENCES);
      if (!parsed) continue;
      if (parsed.unsupported) {
        unknown.push(url);
        continue;
      }
      for (const o of parsed.occurrences) {
        if (o.cancelled || o.show === "free" || o.declined.some((a) => own.has(a))) continue;
        out.push(o.allDay ? days(o.start, o.end, zone) : [Date.parse(o.start), Date.parse(o.end)]);
      }
    }
    // Series with a rule we cannot work out. Asked for a single time, the
    // server's own answer counts: something of them lies there. In the
    // overview they are missing; whoever picks such a time finds it taken.
    if (unknown.length && to - from <= 2 * DAY) {
      const there = await client.query(calendar, davTime(from), davTime(to), false);
      unknown = unknown.filter((url) => there.has(url));
      if (unknown.length) out.push([from, to]);
    }
    return out;
  });
}

// ---- One booking's event ----

export type BookedEvent = { title: string; place: string; link: string; start: number; end: number };
const content = (e: BookedEvent) => ({ title: e.title, allDay: false, start: minute(Temporal.Instant.fromEpochMilliseconds(e.start)), end: minute(Temporal.Instant.fromEpochMilliseconds(e.end)), description: describe("", e.link), location: e.place });
const googleEvent = (e: BookedEvent) => ({
  summary: e.title,
  description: describe("", e.link),
  location: e.place,
  start: { dateTime: iso(e.start), date: null },
  end: { dateTime: iso(e.end), date: null },
  transparency: "opaque",
});
const graphEvent = (e: BookedEvent) => ({
  subject: e.title,
  body: { contentType: "text", content: describe("", e.link) },
  location: { displayName: e.place },
  isAllDay: false,
  showAs: "busy",
  start: { dateTime: iso(e.start).slice(0, 19), timeZone: "UTC" },
  end: { dateTime: iso(e.end).slice(0, 19), timeZone: "UTC" },
});
const googleUrl = (calendarId: string, eventId: string) => `${googleEvents(calendarId)}/${encodeURIComponent(eventId)}`;
const graphUrl = (eventId: string) => `${GRAPH}/me/events/${encodeURIComponent(eventId)}`;

const nameOf = (key: string) => key.replace(/[^a-z0-9]/gi, "").toLowerCase();
// The id an event will be known by; Microsoft gives its own.
export function plannedId(conn: ConnectionRow, calendarId: string, key: string): string | null {
  // Google's ids: 0–9 and a–v.
  if (conn.provider === "google") return `f${nameOf(key)}`;
  return conn.provider === "caldav" ? new URL(`${davCalendar(caldavSecret(conn), calendarId)}${nameOf(key)}.ics`).pathname : null;
}
const graphIds = z.array(z.object({ id: z.string(), transactionId: z.string().nullish() }));
// `key` names the event: entered twice with the same one (an answer that got
// lost), it is there once. Returns the id it is known by.
export async function enterEvent(conn: ConnectionRow, calendarId: string, key: string, e: BookedEvent): Promise<string> {
  const name = nameOf(key);
  if (conn.provider === "google") {
    const id = plannedId(conn, calendarId, key)!;
    const answer = await call(conn, "POST", googleEvents(calendarId), { id, ...googleEvent(e) });
    if (answer.status === 409) await changeEvent(conn, calendarId, id, e);
    else if (answer.status !== 200 && answer.status !== 201) failed(answer, "create");
    return id;
  }
  if (conn.provider === "microsoft") {
    const answer = await call(conn, "POST", `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/events`, { transactionId: name, ...graphEvent(e) }, GRAPH_TIMES);
    if (answer.status === 200 || answer.status === 201) return String(answer.data?.id ?? "") || unreadable();
    if (answer.status !== 409) failed(answer, "create");
    // There already, without telling its id.
    const listed = await call(conn, "GET", `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/calendarView?startDateTime=${encodeURIComponent(iso(e.start - DAY))}&endDateTime=${encodeURIComponent(iso(e.end + DAY))}&$select=id,transactionId`, undefined, GRAPH_TIMES);
    const mine = graphIds.parse(listed.data?.value ?? []).find((x) => x.transactionId === name);
    return mine?.id ?? failed(answer, "create");
  }
  return await withDav(conn, async (client, secret) => {
    const url = `${davCalendar(secret, calendarId)}${name}.ics`;
    const ics = newIcsEvent(content(e), { uid: name, link: e.link, rowId: name });
    let saved: Awaited<ReturnType<typeof client.put>>;
    try {
      saved = await client.put(url, ics, { create: true });
    } catch (error) {
      if (!(error instanceof DavChanged)) throw error;
      saved = await client.put(url, ics, {});
    }
    if (!saved) throw new DavFailed("event write", 404);
    return new URL(saved.url).pathname;
  });
}
// False: it is no longer there.
export async function changeEvent(conn: ConnectionRow, calendarId: string, eventId: string, e: BookedEvent): Promise<boolean> {
  if (conn.provider !== "caldav") {
    const answer = conn.provider === "google" ? await call(conn, "PATCH", googleUrl(calendarId, eventId), googleEvent(e)) : await call(conn, "PATCH", graphUrl(eventId), graphEvent(e), GRAPH_TIMES);
    if (answer.status === 404 || answer.status === 410) return false;
    if (answer.status !== 200) failed(answer, "update");
    return true;
  }
  return await withDav(conn, async (client, secret) => {
    const url = canonicalUrl(eventId, davCalendar(secret, calendarId));
    const current = url && (await client.get(url));
    if (!url || !current) return false;
    // Written over what is there: the booking says when it is.
    return !!(await client.put(url, patchIcsEvent(current.ics, content(e)), {}));
  });
}
export async function removeEvent(conn: ConnectionRow, calendarId: string, eventId: string): Promise<void> {
  if (conn.provider !== "caldav") {
    const answer = await call(conn, "DELETE", conn.provider === "google" ? googleUrl(calendarId, eventId) : graphUrl(eventId));
    if (![200, 204, 404, 410].includes(answer.status)) failed(answer, "delete");
    return;
  }
  await withDav(conn, async (client, secret) => {
    const url = canonicalUrl(eventId, davCalendar(secret, calendarId));
    if (url) await client.remove(url);
  });
}
const googleTimes = z.object({ date: z.string().nullish(), dateTime: z.string().nullish() }).nullish();
const googleEventTimes = z.object({ status: z.string().nullish(), start: googleTimes, end: googleTimes });
// When it is by now; null: deleted (or cancelled).
export async function eventTime(conn: ConnectionRow, calendarId: string, eventId: string): Promise<{ start: number; end: number; allDay: boolean } | null> {
  if (conn.provider === "google") {
    const answer = await call(conn, "GET", `${googleUrl(calendarId, eventId)}?fields=status,start,end`);
    if (answer.status === 404 || answer.status === 410) return null;
    if (answer.status !== 200) failed(answer, "event read");
    const e = googleEventTimes.nullable().parse(answer.data);
    if (e?.status === "cancelled") return null;
    if (e?.start?.date) return { start: 0, end: 0, allDay: true };
    if (!e?.start?.dateTime || !e.end?.dateTime) return unreadable();
    return { start: Date.parse(e.start.dateTime), end: Date.parse(e.end.dateTime), allDay: false };
  }
  if (conn.provider === "microsoft") {
    // In its calendar: a deleted event lies in another folder.
    const answer = await call(conn, "GET", `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?$select=start,end,isAllDay,isCancelled`, undefined, GRAPH_TIMES);
    if (answer.status === 404 || answer.status === 410) return null;
    if (answer.status !== 200) failed(answer, "event read");
    const e = graphEventTimes.nullable().parse(answer.data);
    if (e?.isCancelled) return null;
    if (e?.isAllDay) return { start: 0, end: 0, allDay: true };
    if (!e?.start || !e.end) return unreadable();
    return { start: graphInstant(e.start).epochMilliseconds, end: graphInstant(e.end).epochMilliseconds, allDay: false };
  }
  return await withDav(conn, async (client, secret) => {
    const url = canonicalUrl(eventId, davCalendar(secret, calendarId));
    const current = url && (await client.get(url));
    if (!current) return null;
    const far = { from: Temporal.Instant.fromEpochMilliseconds(0), to: Temporal.Instant.fromEpochMilliseconds(Date.now() + 5 * 365 * DAY) };
    const e = icsOccurrences(current.ics, "UTC", far, 1)?.occurrences[0];
    if (!e || e.cancelled) return null;
    return e.allDay ? { start: 0, end: 0, allDay: true } : { start: Date.parse(e.start), end: Date.parse(e.end), allDay: false };
  });
}
