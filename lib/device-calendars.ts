// Device calendars: the iPhone/iPad and Android app and the Mac desktop app
// read the calendars on the device (EventKit, Android's CalendarContract –
// every account there, "On my iPhone", local and Exchange calendars
// included) and bring their events into a Flowplan calendar database, one
// way: the device is the source, Flowplan follows.
//
// - POST /api/device-calendars/sync (syncDeviceCalendar): one calendar of
//   one device, the events of a range (about −30 … +365 days, at most 5000
//   per request; the client splits a longer list by range). The first sync
//   of (person, deviceId, calendarId) makes the database
//   "<calendar> (<device>)" in the person's first private space of the
//   workspace (lib/personal-tasks.ts privateSpace: never an encrypted one,
//   the server writes the records) with a calendar view as its default.
//   Every sync upserts the records by `uid` (the client's id of the event
//   and occurrence) and removes the records of that calendar whose uid is
//   missing – only those that start within the range sent, so a split
//   list removes nothing of the other parts.
// - The synced properties (title, start, end, location, notes, URL) of
//   those records are read-only in Flowplan (assertDeviceCalendarWritable,
//   called by rowChanged for every write path; the database view locks the
//   cells, deviceCalendarPageData). Further properties and the records'
//   pages stay editable. Deleting the database unlinks it: the next sync of
//   that calendar is refused with 410 until the app connects it again
//   (`restart`).
// - Disconnecting (DELETE /api/device-calendars, Settings → Kalender &
//   Issues → Gerätekalender) keeps the database as a normal one.
// - The colour (#1737): the device's (`color`, written by every sync) until
//   the owner chooses another one in the settings (`custom_color`,
//   setDeviceCalendarColor; no sync touches it).
//
// The links: device_calendar_links (one per person, device and calendar;
// `unlinked_at` once disconnected or its database deleted), the records:
// device_calendar_items (uid → record, with the event's hash and times).
import { createHash } from "node:crypto";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { all, id, lockFor, nowText, one, run, transaction } from "./db";
import { HttpError } from "./auth";
import { pageRole, requireMember } from "./permissions";
import { isEncryptedPage } from "./e2ee-server";
import { ct } from "./content-locale";
import { allow } from "./action-limits";
import { requireModule } from "./instance-modules";
import { rowChanged, rowCreated } from "./automations";
import { trashRow } from "./row-trash";
import { maintainRowOrders } from "./row-order-server";
import { addDays, minute } from "./calendar-sync";
import { hasOffset, validZone } from "./date-values";
import { privateSpace } from "./personal-tasks";
import { CALENDAR_COLOR } from "./calendar-color";
import { DEVICE_FIELDS, DEVICE_FIELD_IDS } from "./device-calendar-records";
import type { Field, Identity, Page, View } from "./types";

const api = import("./api");

export const DEVICE_CALENDAR_MAX_EVENTS = 5000;
// What one request may carry: 5000 events with notes.
export const DEVICE_CALENDAR_MAX_BODY = 12 * 1024 * 1024;
const DAY_MS = 86_400_000;
// The range of one request: the app sends about −30 … +365 days.
const MAX_RANGE_DAYS = 800;
export const DEVICE_PLATFORMS = ["ios", "android", "macos"] as const;

// The fixed property ids of a device calendar database; these are the
// properties the device keeps.
export { DEVICE_FIELDS, DEVICE_FIELD_IDS } from "./device-calendar-records";
export function deviceCalendarSetup(): { fields: Field[]; views: View[] } {
  const F = DEVICE_FIELDS;
  return {
    fields: [
      { id: F.title, name: ct("Titel", "Title"), type: "text" },
      { id: F.start, name: ct("Datum", "Date"), type: "date" },
      { id: F.end, name: ct("Ende", "End"), type: "date" },
      { id: F.location, name: ct("Ort", "Location"), type: "text" },
      { id: F.notes, name: ct("Notizen", "Notes"), type: "text" },
      { id: F.url, name: "URL", type: "url" },
    ],
    views: [
      { id: "calendar", name: ct("Kalender", "Calendar"), type: "calendar", filters: [], sorts: [], dateField: F.start, endDateField: F.end, default: true } as View,
      { id: "table", name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [{ field: F.start, direction: "asc" }] },
    ],
  };
}

/* ---------- Input ---------- */

const text = (max: number) => z.string().max(max * 4).transform((value) => value.replace(/\u0000/g, "").slice(0, max));
const instantText = z.string().max(40);
const dayText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const deviceIdSchema = z.string().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/);
export const calendarIdSchema = z.string().min(1).max(300);
const eventSchema = z.object({
  uid: z.string().min(1).max(400),
  title: text(500).default(""),
  start: instantText,
  end: instantText,
  allDay: z.boolean().default(false),
  location: text(500).nullish(),
  notes: text(10_000).nullish(),
  // Only http(s) links of at most 2000 characters; anything else is dropped
  // (never a javascript: link, whatever the client sends).
  url: z.string().max(20_000).nullish().transform((value) => safeUrl(value)),
  timeZone: z.string().max(100).nullish(),
});
export const syncInput = z.object({
  workspaceId: z.uuid(),
  source: z.object({
    deviceId: deviceIdSchema,
    deviceName: text(100).default(""),
    platform: z.enum(DEVICE_PLATFORMS),
    calendarId: calendarIdSchema,
    title: text(200).default(""),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullish(),
    account: text(100).nullish(),
  }),
  range: z.object({ start: instantText, end: instantText }),
  events: z.array(eventSchema).max(DEVICE_CALENDAR_MAX_EVENTS),
  // Connect again a calendar that was disconnected in Flowplan or whose
  // database was deleted (the sync is refused with 410 until then).
  restart: z.boolean().optional(),
});
export const unlinkInput = z.object({ deviceId: deviceIdSchema, calendarId: calendarIdSchema });
// null: back to the device's colour.
export const colorInput = unlinkInput.extend({ color: z.string().regex(CALENDAR_COLOR).nullable() });

const invalid = () => new HttpError(400, "Ungültige Anfrage.");
export function safeUrl(value: string | null | undefined): string {
  const text = (value || "").trim();
  if (!text || text.length > 2000) return "";
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? text : "";
  } catch {
    return "";
  }
}
// An instant: with an offset or Z; a local time in `zone` (else UTC); a day
// as its midnight in UTC.
function instantOf(value: string, zone?: string | null): Temporal.Instant {
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return Temporal.Instant.from(`${value}T00:00:00Z`);
    if (hasOffset(value)) return Temporal.Instant.from(value);
    const local = Temporal.PlainDateTime.from(value);
    return local.toZonedDateTime(zone && validZone(zone) ? zone : "UTC", { disambiguation: "compatible" }).toInstant();
  } catch {
    throw invalid();
  }
}
const dayOf = (value: string) => {
  const day = value.slice(0, 10);
  try {
    return Temporal.PlainDate.from(dayText.parse(day)).toString();
  } catch {
    throw invalid();
  }
};

type Times = { start: string; end: string; startMs: number; endMs: number };
// An event's start and end as the records keep them: all-day as days, the
// device's exclusive end as the last day (as Google's, lib/calendar-sync.ts);
// a timed one as UTC minutes, an end before the start as the start.
export function eventTimes(event: { start: string; end: string; allDay: boolean; timeZone?: string | null }): Times {
  if (event.allDay) {
    const start = dayOf(event.start);
    const exclusive = dayOf(event.end);
    let end = exclusive > start ? addDays(exclusive, -1) : start;
    if (end < start) end = start;
    return { start, end, startMs: Date.parse(`${start}T00:00:00Z`), endMs: Date.parse(`${addDays(end, 1)}T00:00:00Z`) };
  }
  const first = instantOf(event.start, event.timeZone),
    last = instantOf(event.end, event.timeZone);
  const until = Temporal.Instant.compare(last, first) < 0 ? first : last;
  return { start: minute(first), end: minute(until), startMs: first.epochMilliseconds, endMs: Math.max(until.epochMilliseconds, first.epochMilliseconds + 1) };
}

type Event = z.infer<typeof eventSchema>;
// The record's cells of an event.
export function eventCells(event: Event, times: Times): Record<string, unknown> {
  const F = DEVICE_FIELDS;
  return {
    [F.title]: event.title.trim() || ct("Termin", "Event"),
    [F.start]: times.start,
    [F.end]: times.end === times.start && event.allDay ? "" : times.end,
    [F.location]: (event.location || "").trim(),
    [F.notes]: (event.notes || "").trim(),
    [F.url]: (event.url || "").trim(),
  };
}
const hashOf = (cells: Record<string, unknown>) =>
  createHash("sha256")
    .update(JSON.stringify(DEVICE_FIELD_IDS.map((key) => cells[key] ?? "")))
    .digest("hex")
    .slice(0, 32);

/* ---------- Links ---------- */

type LinkRow = {
  id: string;
  user_id: string;
  device_id: string;
  calendar_id: string;
  workspace_id: string;
  page_id: string | null;
  device_name: string;
  platform: string;
  title: string;
  color: string | null;
  custom_color: string | null;
  account: string | null;
  created_at: number;
  last_sync_at: number | null;
  unlinked_at: number | null;
};

// Per person: syncs per minute and per hour (each calendar of each device
// is one request, a long list several).
const LIMITS = [
  [60, 60_000],
  [1200, 3_600_000],
] as const;
export function limitDeviceCalendars(user: Pick<Identity, "id">) {
  for (const [max, windowMs] of LIMITS)
    if (!allow(`device-calendars-${windowMs}:${user.id}`, max, windowMs))
      throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
}

const UNLINKED = "Dieser Kalender ist in Flowplan nicht mehr verbunden. Verbinde ihn in der App erneut.";
// The database of a link, while it exists (not in the trash).
async function linkedDatabase(link: LinkRow): Promise<Page | null> {
  if (!link.page_id) return null;
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", link.page_id);
  if (!page || page.deleted_at || page.kind !== "database") return null;
  return page;
}
async function requireWritable(user: Identity, page: Page) {
  const role = await pageRole(user, page);
  if (role !== "owner" && role !== "editor") throw new HttpError(403, "Keine Berechtigung für diese Datenbank.");
  if (page.locked) throw new HttpError(423, "Diese Datenbank ist gesperrt.");
  if (await isEncryptedPage(page)) throw new HttpError(409, "Die Datenbank liegt in einem verschlüsselten Bereich.");
}
// Disconnected: the records become normal ones, the link stays as a mark
// (refused syncs until the app connects again).
async function unlink(linkId: string) {
  await run("DELETE FROM device_calendar_items WHERE link_id=?", linkId);
  await run("UPDATE device_calendar_links SET unlinked_at=?,page_id=NULL WHERE id=?", Date.now(), linkId);
}

async function createDatabase(user: Identity, workspaceId: string, source: z.infer<typeof syncInput>["source"]) {
  const space = await privateSpace(user, workspaceId);
  const title = `${source.title.trim() || ct("Kalender", "Calendar")}${source.deviceName.trim() ? ` (${source.deviceName.trim()})` : ""}`.slice(0, 300);
  const made = (await (await api).command(user, { action: "page.create", workspaceId, spaceId: space.id, title, kind: "database", databaseKind: "empty" }, true)) as { id: string };
  const setup = deviceCalendarSetup();
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(setup.fields), JSON.stringify(setup.views), made.id);
  await run("UPDATE pages SET icon=? WHERE id=?", "📅", made.id);
  return made.id;
}

export type DeviceSyncResult = { databaseId: string; created: number; updated: number; removed: number; unchanged: number; databaseCreated: boolean };

export async function syncDeviceCalendar(user: Identity, raw: unknown): Promise<DeviceSyncResult> {
  const input = syncInput.parse(raw);
  await requireModule("calendar");
  // The apps' device token reads only elsewhere; the route passes it as a writer.
  if (user.apiScope && user.apiScope !== "write") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  const writer = user;
  await requireMember(writer, input.workspaceId, "editor");
  const { source } = input;
  const from = instantOf(input.range.start).epochMilliseconds,
    to = instantOf(input.range.end).epochMilliseconds;
  if (!(to > from) || to - from > MAX_RANGE_DAYS * DAY_MS) throw new HttpError(400, "Ungültiger Zeitraum.");
  // The events, each uid once (the last one wins).
  const events = new Map<string, { event: Event; times: Times }>();
  for (const event of input.events) events.set(event.uid, { event, times: eventTimes(event) });

  const lock = `device-calendar:${user.id}:${source.deviceId}:${source.calendarId}`;
  const linkOf = async () => await one<LinkRow>("SELECT * FROM device_calendar_links WHERE user_id=? AND device_id=? AND calendar_id=?", user.id, source.deviceId, source.calendarId);
  // Its database deleted since (trash or gone): unlinked – also when the
  // refusal below ends this request.
  await transaction(async () => {
    await lockFor(lock);
    const link = await linkOf();
    if (link && !link.unlinked_at && !(await linkedDatabase(link))) await unlink(link.id);
  }, writer);
  return await transaction(async () => {
    await lockFor(lock);
    let link = await linkOf();
    let page = link && !link.unlinked_at ? await linkedDatabase(link) : null;
    if (link?.unlinked_at && !input.restart) throw new HttpError(410, UNLINKED);
    if (link && !link.unlinked_at && link.workspace_id !== input.workspaceId)
      throw new HttpError(409, "Dieser Kalender wird schon in einen anderen Arbeitsbereich übernommen.");
    let databaseCreated = false;
    if (!link || link.unlinked_at) {
      const pageId = await createDatabase(writer, input.workspaceId, source);
      databaseCreated = true;
      if (link)
        await run(
          "UPDATE device_calendar_links SET workspace_id=?,page_id=?,unlinked_at=NULL,created_at=?,last_sync_at=NULL WHERE id=?",
          input.workspaceId,
          pageId,
          Date.now(),
          link.id,
        );
      else
        await run(
          "INSERT INTO device_calendar_links(id,user_id,device_id,calendar_id,workspace_id,page_id,device_name,platform,title,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
          id(),
          user.id,
          source.deviceId,
          source.calendarId,
          input.workspaceId,
          pageId,
          source.deviceName,
          source.platform,
          source.title,
          Date.now(),
        );
      link = (await one<LinkRow>("SELECT * FROM device_calendar_links WHERE user_id=? AND device_id=? AND calendar_id=?", user.id, source.deviceId, source.calendarId))!;
      page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
    }
    await requireWritable(writer, page!);
    const database = page!;
    const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", database.id))!.fields) as Field[];
    const result: DeviceSyncResult = { databaseId: database.id, created: 0, updated: 0, removed: 0, unchanged: 0, databaseCreated };
    const items = new Map(
      (await all<{ uid: string; row_id: string; hash: string; start_ms: number; end_ms: number }>("SELECT uid,row_id,hash,start_ms,end_ms FROM device_calendar_items WHERE link_id=?", link.id)).map((item) => [item.uid, item]),
    );
    const now = Date.now();
    for (const [uid, { event, times }] of events) {
      const cells = eventCells(event, times);
      const hash = hashOf(cells);
      const item = items.get(uid);
      const stored = item ? await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", item.row_id, database.id) : undefined;
      if (item && stored) {
        if (item.hash === hash) {
          if (item.start_ms !== times.startMs || item.end_ms !== times.endMs)
            await run("UPDATE device_calendar_items SET start_ms=?,end_ms=? WHERE link_id=? AND uid=?", times.startMs, times.endMs, link.id, uid);
          result.unchanged++;
          continue;
        }
        const before = JSON.parse(stored.cells) as Record<string, unknown>;
        const after = { ...before, ...cells };
        await run("UPDATE rows SET cells=?,version=version+1,updated_at=?,updated_by=? WHERE id=?", JSON.stringify(after), nowText(), user.id, item.row_id);
        await rowChanged("system", database, item.row_id, before, after, fields);
        await run("UPDATE device_calendar_items SET hash=?,start_ms=?,end_ms=?,synced_at=? WHERE link_id=? AND uid=?", hash, times.startMs, times.endMs, now, link.id, uid);
        result.updated++;
        continue;
      }
      // New, or its record was deleted in Flowplan: a new record.
      const rowId = id();
      await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", rowId, database.id, JSON.stringify(cells), now, user.id, user.id);
      await rowCreated(writer, database, rowId);
      await run(
        `INSERT INTO device_calendar_items(link_id,uid,row_id,hash,start_ms,end_ms,synced_at) VALUES(?,?,?,?,?,?,?)
         ON CONFLICT(link_id,uid) DO UPDATE SET row_id=excluded.row_id,hash=excluded.hash,start_ms=excluded.start_ms,end_ms=excluded.end_ms,synced_at=excluded.synced_at`,
        link.id,
        uid,
        rowId,
        hash,
        times.startMs,
        times.endMs,
        now,
      );
      result.created++;
    }
    // Gone from the device: only events that start within the range sent
    // (a split list sends each part with the events starting in it, so an
    // event across the cut is never removed by the part it only reaches).
    for (const item of items.values()) {
      if (events.has(item.uid) || item.start_ms < from || item.start_ms >= to) continue;
      await run("DELETE FROM device_calendar_items WHERE link_id=? AND uid=?", link.id, item.uid);
      if (await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", item.row_id, database.id)) {
        await trashRow(writer, database, item.row_id);
        result.removed++;
      }
    }
    if (result.removed) await maintainRowOrders(database.id);
    await run(
      "UPDATE device_calendar_links SET device_name=?,platform=?,title=?,color=?,account=?,last_sync_at=? WHERE id=?",
      source.deviceName,
      source.platform,
      source.title,
      source.color || null,
      source.account || null,
      now,
      link.id,
    );
    return result;
  }, writer);
}

/* ---------- The person's links ---------- */

export type DeviceCalendarLink = {
  deviceId: string;
  deviceName: string;
  platform: string;
  calendarId: string;
  title: string;
  // The device's colour, and the one chosen in Flowplan instead.
  color: string | null;
  customColor: string | null;
  account: string | null;
  workspaceId: string;
  databaseId: string;
  databaseTitle: string;
  lastSync: number | null;
  count: number;
};
export async function deviceCalendarLinks(user: Identity): Promise<DeviceCalendarLink[]> {
  const links = await all<LinkRow & { page_title: string; page_deleted: string | null }>(
    `SELECT l.*,p.title page_title,p.deleted_at page_deleted FROM device_calendar_links l JOIN pages p ON p.id=l.page_id
     WHERE l.user_id=? AND l.unlinked_at IS NULL ORDER BY l.device_name,l.title`,
    user.id,
  );
  const out: DeviceCalendarLink[] = [];
  for (const link of links) {
    if (link.page_deleted) continue;
    const count = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM device_calendar_items WHERE link_id=?", link.id))?.n || 0);
    out.push({
      deviceId: link.device_id,
      deviceName: link.device_name,
      platform: link.platform,
      calendarId: link.calendar_id,
      title: link.title,
      color: link.color,
      customColor: link.custom_color,
      account: link.account,
      workspaceId: link.workspace_id,
      databaseId: link.page_id!,
      databaseTitle: link.page_title,
      lastSync: link.last_sync_at,
      count,
    });
  }
  return out;
}

// The colour the calendar has in Flowplan; only its owner's own link.
export async function setDeviceCalendarColor(user: Identity, raw: unknown) {
  const input = colorInput.parse(raw);
  if (user.apiScope && user.apiScope !== "write") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  const color = input.color?.toLowerCase() ?? null;
  const changed = await run(
    "UPDATE device_calendar_links SET custom_color=? WHERE user_id=? AND device_id=? AND calendar_id=? AND unlinked_at IS NULL",
    color,
    user.id,
    input.deviceId,
    input.calendarId,
  );
  if (!changed.changes) throw new HttpError(404, "Nicht gefunden.");
  return { ok: true, customColor: color };
}

// "Trennen": the database stays, as a normal one.
export async function unlinkDeviceCalendar(user: Identity, raw: unknown) {
  const input = unlinkInput.parse(raw);
  if (user.apiScope && user.apiScope !== "write") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  return await transaction(async () => {
    const link = await one<LinkRow>(
      "SELECT * FROM device_calendar_links WHERE user_id=? AND device_id=? AND calendar_id=? AND unlinked_at IS NULL",
      user.id,
      input.deviceId,
      input.calendarId,
    );
    if (!link) throw new HttpError(404, "Nicht gefunden.");
    const databaseId = link.page_id;
    await unlink(link.id);
    return { ok: true, databaseId, databaseKept: !!databaseId };
  }, user);
}
