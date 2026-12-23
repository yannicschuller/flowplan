// External calendars of meeting rooms (#1472): a room can also be booked in
// another calendar – an ICS link (read only) or a calendar on a CalDAV
// server (read, and Flowplan's bookings are written there). How their times
// hold the room and who wins is in modules/rooms/external-store.ts.
//
// A provider answers what the calendar holds from now on (read) and, when it
// can, takes Flowplan's bookings (writer); Google and Microsoft would be two
// more. Addresses are checked for every request (modules/platform/safe-fetch.ts, the
// CalDAV sync's checkDavUrl); addresses and credentials are sealed, never
// answered by the API and never logged.
//
// One round per calendar, on the leader (startRoomCalendarWorker): read,
// apply, then write what is missing. A round that wrote something is
// followed by another one soon: whoever took the room there in between is
// seen then.
import { z } from "zod";
import { all, audit, id as newId, one, run, transaction } from "@/modules/platform/db";
import { allow } from "@/modules/platform/action-limits";
import { HttpError } from "@/modules/platform/http-error";
import { CalDavClient, DavAuthError, DavChanged, DavFailed, canonicalUrl } from "@/modules/calendar/caldav-client";
import { feedOccurrences, type IcsExpansion, type IcsOccurrence } from "@/modules/calendar/ical-event";
import { fold, icsText } from "@/modules/calendar/ical-format";
import { icsAddress } from "@/modules/calendar/calendar-connect";
import { caldavAllowPrivate, caldavEnabled, checkDavUrl, davError, davSend } from "@/modules/calendar/calendar-sync";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { Temporal, dayRange, validZone } from "@/modules/shared/date-values";
import { pickLocale, translate, type Locale } from "@/modules/i18n/i18n";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { safeFetch } from "@/modules/platform/safe-fetch";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Identity } from "@/modules/shared/types";
import { userLocale } from "@/modules/platform/user-locale";
import { adminRooms, requireRoomAdmin } from "./admin";
import { MAX_REWRITES, applyBusy, calendarOf, closeCalendar, openCalendar, sealCalendar, type Busy, type CalDavSecret, type CalendarError, type CalendarKind, type CalendarRow, type ExportRow, type IcsSecret } from "./external-store";
import { shownDetails } from "./privacy";
import { DAY, HOLDS, MINUTE, ROOM_TEXTS, lockRoom, roomChanged, roomRow, type BookingRow, type SlotRow } from "./store";
import { HORIZON_MS, freshen } from "./sync";

const EVERY = { caldav: 2 * MINUTE, ics: 10 * MINUTE } satisfies Record<CalendarKind, number>;
// Unchanged by its ctag, a calendar is read whole all the same now and then:
// series go on.
const WHOLE_MS = 6 * 60 * MINUTE;
const AFTER_WRITE_MS = 15_000;
const LEASE_MS = 5 * MINUTE;
const MAX_BYTES = 8_000_000;
const MAX_OCCURRENCES = 2000;
const MAX_TIMES = 5000;
const WRITES_PER_ROUND = 40;

class CalendarFailed extends Error {
  constructor(readonly code: CalendarError) {
    super(code);
  }
}
function errorCode(cause: unknown): CalendarError {
  if (cause instanceof CalendarFailed) return cause.code;
  if (cause instanceof DavAuthError) return "auth";
  if (cause instanceof DavChanged) return "write";
  if (cause instanceof DavFailed) return cause.status === 404 || cause.status === 410 ? "gone" : cause.status === 403 ? "forbidden" : "unreachable";
  if (cause instanceof HttpError) return /zu groß/.test(cause.message) ? "too_large" : cause.status === 400 || /Interne Adressen/.test(cause.message) ? "address" : "unreachable";
  return "unreachable";
}

// ---- Reading ----

// `found`: an event of the calendar that is one of Flowplan's bookings.
type Found = { slot: string; href: string; etag: string; start: number; end: number; cancelled: boolean };
type Read = { times: (Busy & { uid: string })[]; found: Found[]; skipped: number; ctag: string };
type Provider = {
  // null: nothing changed since `ctag`.
  read(secret: IcsSecret | CalDavSecret, options: { zone: string; ctag: string; now: number }): Promise<Read | null>;
  // Writes one event (`ics` null: takes it out); answers where it is now.
  writer?: (secret: IcsSecret | CalDavSecret) => { save(e: Pick<ExportRow, "href" | "etag">, uid: string, ics: string): Promise<{ href: string; etag: string }>; remove(href: string, etag: string): Promise<void> };
};

function icsSecret(secret: IcsSecret | CalDavSecret): IcsSecret {
  if ("url" in secret) return secret;
  throw new CalendarFailed("address");
}
function davSecret(secret: IcsSecret | CalDavSecret): CalDavSecret {
  if ("calendar" in secret) return secret;
  throw new CalendarFailed("address");
}
const addressOf = (secret: IcsSecret | CalDavSecret) => ("url" in secret ? secret.url : secret.calendar);

const uidOf = (slotId: string) => `flowplan-room-${slotId}@flowplan`;
const slotOf = (uid: string) => /^flowplan-room-([0-9a-f-]{36})@flowplan$/i.exec(uid)?.[1]?.toLowerCase() ?? null;
function span(e: IcsOccurrence, zone: string): [number, number] {
  return e.allDay ? dayRange(e.start, e.end, zone) : [Date.parse(e.start), Date.parse(e.end)];
}
const windowOf = (now: number) => ({ from: Temporal.Instant.fromEpochMilliseconds(now - DAY), to: Temporal.Instant.fromEpochMilliseconds(now + HORIZON_MS) });
const line = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max) || null;
// What of the events holds the room: all but cancelled ones and those shown
// as free, whole days in the room's own time zone.
function collect(read: Read, events: (IcsExpansion | null)[], zone: string, now: number) {
  for (const event of events) {
    // An unknown repeat rule or a time nobody can read: said, not taken for free.
    if (!event || event.unsupported || event.occurrences.length >= MAX_OCCURRENCES) read.skipped++;
    for (const e of event?.occurrences ?? []) {
      if (e.cancelled || e.show === "free") continue;
      const [start, end] = span(e, zone);
      if (!(end > now) || start >= now + HORIZON_MS) continue;
      const organizer = line(e.organizerName, 100);
      read.times.push({ uid: e.uid, start, end, title: e.confidential ? null : line(e.title, 200), organizer: e.confidential || organizer?.includes("@") ? null : organizer });
    }
  }
}
function limited(read: Read): Read {
  if (read.times.length <= MAX_TIMES) return read;
  read.times.sort((a, b) => a.start - b.start);
  return { ...read, times: read.times.slice(0, MAX_TIMES), skipped: read.skipped + 1 };
}

const ics: Provider = {
  async read(secret, { zone, now }) {
    const { url } = icsSecret(secret);
    const answer = await safeFetch(url, { maxBytes: MAX_BYTES, timeout: 20_000, accept: "text/calendar, text/plain;q=0.8", allowPrivate: caldavAllowPrivate() });
    if (answer.status === 401 || answer.status === 403) throw new CalendarFailed("forbidden");
    if (answer.status === 404 || answer.status === 410) throw new CalendarFailed("gone");
    if (answer.status !== 200) throw new CalendarFailed("unreachable");
    // One that was cut off would leave the room free where it is not.
    if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(answer.body) || !/END:VCALENDAR\s*$/i.test(answer.body)) throw new CalendarFailed("not_calendar");
    const read: Read = { times: [], found: [], skipped: 0, ctag: "" };
    collect(read, feedOccurrences(answer.body, zone, windowOf(now), MAX_OCCURRENCES), zone, now);
    return limited(read);
  },
};

const davClient = (s: CalDavSecret) => new CalDavClient(davSend(s, [new URL(s.home).origin]));
const davTime = (ms: number) => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
const caldav: Provider = {
  async read(secret, { zone, ctag, now }) {
    const s = davSecret(secret);
    const client = davClient(s);
    const state = await client.state(s.calendar);
    const version = state.ctag || state.syncToken;
    if (version && version === ctag) return null;
    const events = await client.query(s.calendar, davTime(now - DAY), davTime(now + HORIZON_MS), true);
    // Servers that leave the events out of the list are asked for them.
    const bare = [...events].filter(([, e]) => e.etag && !e.ics).map(([url]) => url);
    if (bare.length) for (const [url, e] of await client.multiget(s.calendar, bare, true)) events.set(url, e);
    const read: Read = { times: [], found: [], skipped: 0, ctag: version };
    for (const [href, { etag, ics: text }] of events) {
      if (!text) continue;
      const parts = feedOccurrences(text, zone, windowOf(now), MAX_OCCURRENCES);
      const own = parts[0]?.occurrences[0];
      const slot = own && slotOf(own.uid);
      if (!slot) {
        collect(read, parts, zone, now);
        continue;
      }
      const [start, end] = span(own, zone);
      read.found.push({ slot, href, etag, start, end, cancelled: own.cancelled || own.show === "free" || parts.length > 1 || !!parts[0]?.series });
      read.times.push({ uid: own.uid, start, end, title: null, organizer: null });
    }
    return limited(read);
  },
  writer(secret) {
    const s = davSecret(secret);
    const client = davClient(s);
    return {
      async save(e, uid, text) {
        const url = e.href || `${s.calendar}${encodeURIComponent(uid.replace(/@.*$/, ""))}.ics`;
        try {
          const saved = await client.put(url, text, e.href ? { etag: e.etag } : { create: true });
          // The calendar itself is gone.
          if (!saved && !e.href) throw new DavFailed("event write", 404);
          return saved ? { href: saved.url, etag: saved.etag } : { href: "", etag: "" };
        } catch (error) {
          if (!(error instanceof DavChanged)) throw error;
          // Changed there, or it is there already (a restored backup): this
          // booking is changed in Flowplan, its version counts.
          const there = await client.get(url);
          if (!there) return { href: "", etag: "" };
          const saved = await client.put(url, text, { etag: there.etag });
          return saved ? { href: saved.url, etag: saved.etag } : { href: "", etag: "" };
        }
      },
      remove: async (href) => await client.remove(href),
    };
  },
};
const providers = { ics, caldav } satisfies Record<CalendarKind, Provider>;

// ---- One round of one calendar ----

const minute = (ms: number) => Math.floor(ms / MINUTE);
async function takeIn(c: CalendarRow, read: Read, now: number) {
  // Flowplan's own events: known by their slot, never in their own way.
  const slots = new Set((await all<{ id: string }>("SELECT s.id FROM room_slots s JOIN room_bookings b ON b.id=s.booking_id WHERE s.room_id=? AND b.external=0", c.room_id)).map((s) => s.id));
  const exports = new Map((await all<ExportRow>("SELECT * FROM room_exports WHERE calendar_id=?", c.id)).map((e) => [e.slot_id, e]));
  const mine = (slot: string | null) => !!slot && (slots.has(slot) || exports.has(slot));
  // A meeting whose invitation the room's calendar holds as well is one event.
  const meetings = new Set(
    (await all<{ uid: string; start_ms: number }>("SELECT m.uid,s.start_ms FROM room_slots s JOIN room_bookings b ON b.id=s.booking_id JOIN sched_meetings m ON m.id=b.meeting_id WHERE s.room_id=? AND s.state='booked' AND s.end_ms>?", c.room_id, now)).map((m) => `${m.uid}|${Number(m.start_ms)}`),
  );
  await applyBusy(c, read.times.filter((t) => !mine(slotOf(t.uid)) && !meetings.has(`${t.uid}|${t.start}`)), now);
  const found = new Map(read.found.map((f) => [f.slot, f]));
  // Written before, but gone or changed there: written again (writeOut).
  for (const e of exports.values()) {
    if (Number(e.end_ms) <= now || Number(e.start_ms) >= now + HORIZON_MS - DAY || !e.href || e.rewrites >= MAX_REWRITES) continue;
    const f = found.get(e.slot_id);
    if (f && !f.cancelled && minute(f.start) === minute(Number(e.start_ms)) && minute(f.end) === minute(lastMinute(Number(e.start_ms), Number(e.end_ms)))) {
      if (f.etag !== e.etag || f.href !== e.href) await run("UPDATE room_exports SET href=?,etag=? WHERE calendar_id=? AND slot_id=?", f.href, f.etag, c.id, e.slot_id);
    } else await run("UPDATE room_exports SET href=?,etag=?,start_ms=0,rewrites=rewrites+1 WHERE calendar_id=? AND slot_id=?", f?.href ?? "", f?.etag ?? "", c.id, e.slot_id);
  }
  // Ours, but not remembered (a restored backup).
  for (const f of read.found)
    if (slots.has(f.slot) && !exports.has(f.slot))
      await run("INSERT INTO room_exports(calendar_id,slot_id,href,etag,start_ms,end_ms) VALUES(?,?,?,?,?,?) ON CONFLICT(calendar_id,slot_id) DO NOTHING", c.id, f.slot, f.href, f.etag, f.start, f.end);
}

// What the other calendar is told of a booking: title and name only when
// its organizer lets the room show them, else that the room is taken.
async function wording(booking: BookingRow): Promise<{ title: string; note: string }> {
  let lang: Locale = "de";
  if (booking.organizer_id) lang = await userLocale(booking.organizer_id);
  else if (booking.display_id) {
    const display = await one<{ lang: string | null; device_lang: string }>("SELECT lang,device_lang FROM displays WHERE id=?", booking.display_id);
    lang = pickLocale(display?.lang ?? undefined, display?.device_lang ?? null);
    await ensureCatalog(lang);
  }
  const t = translate(lang);
  const shown = await shownDetails(booking, lang);
  return { title: shown ? [shown.title, shown.organizer].filter(Boolean).join(" · ") : t("Belegt", "Busy"), note: t("Gebucht in Flowplan. Änderungen bitte dort.", "Booked in Flowplan. Please change it there.") };
}
// An event lasts a minute at least (a booking ended right after it began).
const lastMinute = (start: number, end: number) => Math.max(end, start + MINUTE);
function eventIcs(slotId: string, start: number, end: number, text: { title: string; note: string }, now: number) {
  const stamp = davTime(now);
  const at = (ms: number) => davTime(minute(ms) * MINUTE);
  return (
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Flowplan//Rooms//EN",
      "BEGIN:VEVENT",
      `UID:${uidOf(slotId)}`,
      `DTSTAMP:${stamp}`,
      `LAST-MODIFIED:${stamp}`,
      `SEQUENCE:${Math.floor(now / 1000) % 2_000_000_000}`,
      `DTSTART:${at(start)}`,
      `DTEND:${at(lastMinute(start, end))}`,
      `SUMMARY:${icsText(text.title)}`,
      `DESCRIPTION:${icsText(text.note)}`,
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE",
      "END:VEVENT",
      "END:VCALENDAR",
    ]
      .map(fold)
      .join("\r\n") + "\r\n"
  );
}
// Brings Flowplan's bookings of the room into the calendar; answers whether
// it wrote anything and whether more is waiting.
async function writeOut(c: CalendarRow, now: number): Promise<{ wrote: boolean; more: boolean }> {
  const secret = openCalendar(c);
  const writer = secret && providers[c.kind].writer?.(secret);
  const exports = new Map((await all<ExportRow>("SELECT * FROM room_exports WHERE calendar_id=?", c.id)).map((e) => [e.slot_id, e]));
  if (!writer) return { wrote: false, more: false };
  const held =
    c.writes && !c.closing
      ? await all<SlotRow>(
          `SELECT * FROM room_slots WHERE room_id=? AND end_ms>? AND ${HOLDS} AND booking_id IN (SELECT id FROM room_bookings WHERE room_id=? AND external=0) ORDER BY start_ms LIMIT ${MAX_TIMES}`,
          c.room_id,
          now,
          now,
          c.room_id,
        )
      : [];
  const texts = new Map<string, { title: string; note: string }>();
  let left = WRITES_PER_ROUND,
    wrote = false;
  const forget = async (slotId: string) => await run("DELETE FROM room_exports WHERE calendar_id=? AND slot_id=?", c.id, slotId);
  const save = async (slotId: string, e: ExportRow | undefined, start: number, end: number, text: { title: string; note: string }) => {
    const at = await writer.save({ href: e?.href ?? "", etag: e?.etag ?? "" }, uidOf(slotId), eventIcs(slotId, start, end, text, now));
    wrote = true;
    left--;
    // Gone under its address: created again next time.
    await run(
      "INSERT INTO room_exports(calendar_id,slot_id,href,etag,start_ms,end_ms,title) VALUES(?,?,?,?,?,?,?) ON CONFLICT(calendar_id,slot_id) DO UPDATE SET href=excluded.href,etag=excluded.etag,start_ms=excluded.start_ms,end_ms=excluded.end_ms,title=excluded.title",
      c.id,
      slotId,
      at.href,
      at.etag,
      at.href ? start : 0,
      end,
      text.title,
    );
  };
  const wanted = new Set(held.map((s) => s.id));
  // Times given back first: somebody there may want them.
  for (const e of exports.values()) {
    if (wanted.has(e.slot_id)) continue;
    if (Number(e.end_ms) <= now || !e.href) {
      await forget(e.slot_id);
      continue;
    }
    if (left <= 0) return { wrote, more: true };
    const slot = c.closing ? undefined : await one<SlotRow>("SELECT * FROM room_slots WHERE id=?", e.slot_id);
    // Ended early: it was used until then.
    if (slot?.state === "ended" && c.writes) await save(slot.id, e, Number(slot.start_ms), Number(slot.end_ms), { title: e.title || "Flowplan", note: "" });
    else {
      await writer.remove(e.href, e.etag);
      wrote = true;
      left--;
    }
    await forget(e.slot_id);
  }
  for (const slot of held) {
    const e = exports.get(slot.id);
    if (e && e.rewrites >= MAX_REWRITES) {
      // Changed there again and again: left alone, the administration says so.
      if (Number(e.start_ms) !== Number(slot.start_ms) || Number(e.end_ms) !== Number(slot.end_ms)) await run("UPDATE room_exports SET start_ms=?,end_ms=? WHERE calendar_id=? AND slot_id=?", slot.start_ms, slot.end_ms, c.id, slot.id);
      continue;
    }
    let text = texts.get(slot.booking_id);
    if (!text) texts.set(slot.booking_id, (text = await wording((await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", slot.booking_id))!)));
    if (e?.href && Number(e.start_ms) === Number(slot.start_ms) && Number(e.end_ms) === Number(slot.end_ms) && e.title === text.title) continue;
    if (left <= 0) return { wrote, more: true };
    await save(slot.id, e, Number(slot.start_ms), Number(slot.end_ms), text);
  }
  return { wrote, more: false };
}

const logged = (c: CalendarRow, what: string, code: string) => console.error(`Room calendar ${c.id}: ${what} (${code})`);
// Again after 2, 4, 8 … minutes, at most an hour.
const pause = (failures: number) => Math.min(60, 2 ** Math.min(failures, 6)) * MINUTE;
// `write`: false reads only (while an administrator waits).
export async function syncRoomCalendar(calendarId: string, now = Date.now(), { write = true }: { write?: boolean } = {}): Promise<void> {
  // One at a time, also across instances and beside "Read now".
  if (!(await run("UPDATE room_calendars SET lease=? WHERE id=? AND lease<?", now + LEASE_MS, calendarId, now)).changes) return;
  const c = (await one<CalendarRow>("SELECT * FROM room_calendars WHERE id=?", calendarId))!;
  let phase: "read" | "write" = "read";
  try {
    const secret = openCalendar(c);
    if (c.closing) {
      phase = "write";
      const done = secret ? await writeOut(c, now) : { more: false };
      if (done.more) await run("UPDATE room_calendars SET next_at=?,lease=0 WHERE id=?", now, c.id);
      else await run("DELETE FROM room_calendars WHERE id=?", c.id);
      return;
    }
    // Sealed with another key.
    if (!secret) throw new CalendarFailed("auth");
    const room = await roomRow(c.room_id);
    if (!room) return;
    await freshen([room.id], now);
    const whole = !c.read_at || Number(c.read_at) < now - WHOLE_MS;
    const read = await providers[c.kind].read(secret, { zone: validZone(room.time_zone) ? room.time_zone : "UTC", ctag: whole ? "" : c.ctag, now });
    if (read) {
      await takeIn(c, read, now);
      await run("UPDATE room_calendars SET ctag=?,read_at=?,skipped=? WHERE id=?", read.ctag, now, read.skipped, c.id);
      // Bookings that got the room back.
      await freshen([room.id], now);
    }
    await run("UPDATE room_calendars SET synced_at=? WHERE id=?", now, c.id);
    phase = "write";
    const done = write ? await writeOut(c, now) : { wrote: false, more: true };
    await run("UPDATE room_calendars SET error=NULL,failures=0,lease=0,next_at=? WHERE id=?", done.more ? now : now + (done.wrote ? AFTER_WRITE_MS : EVERY[c.kind]), c.id);
    if (c.error || Number(c.failures)) roomChanged(c.room_id);
  } catch (error) {
    const code = errorCode(error);
    logged(c, phase, code);
    // Ending, and the server does not let its events be taken out: forgotten after a day.
    if (c.closing && Number(c.closing) < now - DAY) await run("DELETE FROM room_calendars WHERE id=?", c.id);
    else
      await run(
        "UPDATE room_calendars SET error=?,failures=failures+1,lease=0,next_at=? WHERE id=?",
        phase === "write" && code !== "auth" && code !== "unreachable" ? "write" : code,
        // What is booked there is still read when only writing fails.
        now + (phase === "write" ? Math.min(pause(Number(c.failures) + 1), 10 * MINUTE) : pause(Number(c.failures) + 1)),
        c.id,
      );
  }
}

// Calendars whose turn it is, and those with a booking that is not there yet.
const PENDING = `closing=0 AND writes=1 AND failures=0 AND (
  EXISTS(SELECT 1 FROM room_slots s JOIN room_bookings b ON b.id=s.booking_id LEFT JOIN room_exports e ON e.slot_id=s.id AND e.calendar_id=room_calendars.id
    WHERE s.room_id=room_calendars.room_id AND b.external=0 AND s.state='booked' AND s.end_ms>? AND (e.slot_id IS NULL OR e.start_ms<>s.start_ms OR e.end_ms<>s.end_ms))
  OR EXISTS(SELECT 1 FROM room_exports e WHERE e.calendar_id=room_calendars.id AND e.end_ms>? AND NOT EXISTS(SELECT 1 FROM room_slots s WHERE s.id=e.slot_id AND s.state='booked')))`;
const AT_ONCE = 5;
export async function roomCalendarsRound(now?: number) {
  if (!(await one("SELECT 1 FROM room_calendars LIMIT 1")) || (await workersPaused())) return 0;
  const at = now ?? Date.now();
  const due = await all<{ id: string }>(`SELECT id FROM room_calendars WHERE lease<? AND (next_at<=? OR (${PENDING})) ORDER BY next_at,id LIMIT 100`, at, at, at, at);
  const waiting = due.map((c) => c.id);
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let id = waiting.shift(); id; id = waiting.shift())
        await syncRoomCalendar(id, now).catch((error) => console.error("Room calendar worker", error));
    }),
  );
  return due.length;
}
const runtime: typeof globalThis & { flowplanRoomCalendars?: ReturnType<typeof setInterval> } = globalThis;
export function startRoomCalendarWorker() {
  if (runtime.flowplanRoomCalendars) return;
  let running = false;
  runtime.flowplanRoomCalendars = setInterval(() => {
    if (running) return;
    running = true;
    leaderDuty("room-calendars", () => roomCalendarsRound())
      .catch((error) => console.error("Room calendar worker", error))
      .finally(() => (running = false));
  }, 15_000);
  runtime.flowplanRoomCalendars.unref?.();
}

// ---- Settings → Instance → Rooms ----

const uuid = z.uuid();
const account = { url: z.string().trim().min(1).max(2000), username: z.string().trim().max(300).default(""), password: z.string().max(1000).default("") };
const kind = z.enum(["ics", "caldav"]);
const input = z.discriminatedUnion("action", [
  // What is under the address: a feed's number of events, or the account's calendars.
  z.object({ action: z.literal("test"), kind, ...account }),
  z.object({ action: z.literal("connect"), room: uuid, kind, ...account, calendar: z.string().max(2000).default(""), writes: z.boolean().default(true), showDetails: z.boolean().default(false) }),
  z.object({ action: z.literal("update"), room: uuid, writes: z.boolean(), showDetails: z.boolean() }),
  z.object({ action: z.literal("read"), room: uuid }),
  z.object({ action: z.literal("disconnect"), room: uuid }),
]);
const TEXTS = {
  limit: "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.",
  address: "Ungültige Adresse.",
  none: "Dieser Raum hat keinen externen Kalender.",
  readOnly: "In diesen Kalender darf Flowplan nicht schreiben. Wähle einen anderen oder schalte das Schreiben aus.",
  calendar: "Unbekannter Kalender.",
  empty: "Dieses Konto hat keine Kalender.",
  demo: "Mit einem Demokonto lassen sich keine Kalender verbinden.",
};
const ERRORS = {
  auth: "Der CalDAV-Server hat Benutzername oder App-Passwort abgelehnt.",
  unreachable: "Der Kalenderserver ist nicht erreichbar.",
  not_calendar: "Die Adresse liefert keinen Kalender.",
  too_large: "Der Kalender ist zu groß.",
  address: "Diese Adresse ist nicht erlaubt.",
  gone: "Unter dieser Adresse gibt es keinen Kalender.",
  forbidden: "Der Kalenderserver erlaubt den Zugriff nicht.",
  write: "In diesen Kalender darf Flowplan nicht schreiben.",
} satisfies Record<CalendarError, string>;
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
function icsUrl(raw: string): string {
  // http only where the instance allows its own network, as for CalDAV.
  if (caldavAllowPrivate() && /^http:\/\//i.test(raw)) {
    const url = URL.canParse(raw) ? new URL(raw) : null;
    return url && !url.username && !url.password ? url.href : fail(400, TEXTS.address);
  }
  const { url, problem } = icsAddress(raw);
  return problem ? fail(400, problem === "scheme" ? "Nur https- oder webcal-Adressen." : TEXTS.address) : url;
}
async function davAccount(raw: string, username: string, password: string) {
  if (!caldavEnabled()) fail(503, "Diese Kalenderverbindung ist auf dieser Instanz nicht eingerichtet.");
  const typed = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (!URL.canParse(typed) || new URL(typed).search || !username || !password) fail(400, "Ungültige Server-Adresse.");
  const start = new URL(typed);
  await checkDavUrl(start);
  try {
    const client = new CalDavClient(davSend({ username, password }, null), checkDavUrl);
    const { home } = await client.discover(start);
    return { server: start.toString(), home, calendars: await client.calendars(home) };
  } catch (error) {
    throw await davError(error, null);
  }
}
async function firstRead(kind: CalendarKind, secret: IcsSecret | CalDavSecret, zone: string) {
  try {
    return (await providers[kind].read(secret, { zone, ctag: "", now: Date.now() }))!;
  } catch (error) {
    return fail(error instanceof HttpError ? error.status : 400, ERRORS[errorCode(error)]);
  }
}

export async function changeRoomCalendar(user: Identity, body: JsonValue, now = Date.now()) {
  requireRoomAdmin(user);
  if (user.demo) fail(403, TEXTS.demo);
  const b = input.parse(body);
  // Each of them asks a server of the person's choice.
  if ((b.action === "test" || b.action === "connect" || b.action === "read") && !allow(`room-calendar:${user.id}`, 60, 60 * MINUTE)) fail(429, TEXTS.limit);
  if (b.action === "test") {
    if (b.kind === "ics") {
      const read = await firstRead("ics", { url: icsUrl(b.url) }, "UTC");
      return { events: read.times.length, skipped: read.skipped };
    }
    const found = await davAccount(b.url, b.username, b.password);
    if (!found.calendars.length) fail(400, TEXTS.empty);
    return { calendars: found.calendars.map((c) => ({ url: c.url, name: c.name, writable: c.writable })) };
  }
  if (b.action === "connect") {
    const room = await roomRow(b.room);
    if (!room) fail(404, ROOM_TEXTS.notFound);
    let secret: IcsSecret | CalDavSecret, label: string, host: string;
    if (b.kind === "ics") {
      secret = { url: icsUrl(b.url) };
      host = label = new URL(secret.url).host;
    } else {
      const found = await davAccount(b.url, b.username, b.password);
      const wanted = canonicalUrl(b.calendar || found.home, found.home);
      const calendar = found.calendars.find((c) => c.url === wanted) ?? fail(400, TEXTS.calendar);
      if (b.writes && !calendar.writable) fail(400, TEXTS.readOnly);
      secret = { server: found.server, home: found.home, calendar: calendar.url, username: b.username, password: b.password };
      label = calendar.name.slice(0, 200);
      host = new URL(found.home).host;
    }
    await firstRead(b.kind, secret, room!.time_zone);
    const writes = b.kind === "caldav" && b.writes;
    const calendarId = await transaction(async () => {
      await lockRoom(b.room);
      if (!(await roomRow(b.room))) fail(404, ROOM_TEXTS.notFound);
      const before = await calendarOf(b.room);
      const known = before && openCalendar(before);
      // The same calendar again (a new password): what is written there stays known.
      const same = before?.kind === b.kind && !!known && addressOf(known) === addressOf(secret);
      const id = same ? before!.id : newId();
      if (same) await run("UPDATE room_calendars SET secret=?,label=?,host=?,show_details=?,writes=?,ctag='',next_at=0,failures=0,error=NULL WHERE id=?", sealCalendar(id, secret), label, host, b.showDetails ? 1 : 0, writes ? 1 : 0, id);
      else {
        await closeCalendar(b.room, now);
        await run(
          "INSERT INTO room_calendars(id,room_id,kind,secret,label,host,show_details,writes,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
          id,
          b.room,
          b.kind,
          sealCalendar(id, secret),
          label,
          host,
          b.showDetails ? 1 : 0,
          writes ? 1 : 0,
          now,
        );
      }
      await run("UPDATE rooms SET source='external',updated_at=? WHERE id=?", now, b.room);
      await audit(user.id, "admin.room.calendar", b.room, `${b.kind} ${host}`);
      roomChanged(b.room);
      return id;
    });
    await syncRoomCalendar(calendarId, now, { write: false });
    return await adminRooms(user, now);
  }
  const calendar = (await calendarOf(b.room)) ?? fail(404, TEXTS.none);
  if (b.action === "read") {
    await run("UPDATE room_calendars SET ctag='' WHERE id=?", calendar.id);
    await syncRoomCalendar(calendar.id, now, { write: false });
  } else
    await transaction(async () => {
      await lockRoom(b.room);
      if (b.action === "disconnect") {
        await closeCalendar(b.room, now);
        await audit(user.id, "admin.room.calendar.remove", b.room, `${calendar.kind} ${calendar.host}`);
      } else {
        // The titles come with the next read; switched off, they go at once.
        await run("UPDATE room_calendars SET show_details=?,writes=?,ctag='',read_at=NULL,next_at=0 WHERE id=?", b.showDetails ? 1 : 0, calendar.kind === "caldav" && b.writes ? 1 : 0, calendar.id);
        if (!b.showDetails) await run("UPDATE room_slots SET title=NULL,organizer=NULL WHERE room_id=?", b.room);
        await audit(user.id, "admin.room.calendar", b.room, [b.writes ? "writes" : "", b.showDetails ? "titles" : ""].filter(Boolean).join(" "));
      }
      roomChanged(b.room);
    });
  return await adminRooms(user, now);
}
