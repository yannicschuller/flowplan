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
// - Merged calendars (#1757, mergeDeviceCalendars): the same calendar on
//   two devices, one database. One link brings the events, the others point
//   at it (`standby_of`) and their syncs change nothing, so a device that is
//   behind never overwrites the newer state. When the first has not synced
//   for STANDBY_AFTER_MS, or is disconnected, the next one to sync takes
//   over: event ids differ between devices, so its events find their
//   records by title and times.
//
// The links: device_calendar_links (one per person, device and calendar;
// `unlinked_at` once disconnected or its database deleted), the records:
// device_calendar_items (uid → record, with the event's hash and times).
import { createHash } from "node:crypto";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { all, id, lockFor, nowText, one, run, transaction } from "./db";
import { HttpError } from "./auth";
import { isGuest, pageRole, requireMember, writableSpaceIds } from "./permissions";
import { isEncryptedPage, requirePlaintextSpace } from "./e2ee-server";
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
import { SPACE_ORDER } from "./space-order";
import type { Field, Identity, Page, Space, View } from "./types";

const api = import("./api");

export const DEVICE_CALENDAR_MAX_EVENTS = 5000;
// What one request may carry: 5000 events with notes.
export const DEVICE_CALENDAR_MAX_BODY = 12 * 1024 * 1024;
const DAY_MS = 86_400_000;
export const STANDBY_AFTER_MS = DAY_MS;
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
  // Where the first sync makes the database (#1887); without one, in the
  // person's first private space. Later syncs leave it alone.
  spaceId: z.uuid().nullish(),
});
export const unlinkInput = z.object({ deviceId: deviceIdSchema, calendarId: calendarIdSchema });
// The calendar and the one whose database stays.
export const mergeInput = unlinkInput.extend({ into: unlinkInput });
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
    [F.title]: event.title.trim() || ct("Termin", "Event||calendar"),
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
  standby_of: string | null;
};
const linkKey = (userId: string, deviceId: string, calendarId: string) => `device-calendar:${userId}:${deviceId}:${calendarId}`;
const pageKey = (pageId: string) => `device-calendar-page:${pageId}`;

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
  if (page.locked) throw new HttpError(423, "Diese Datenbank ist schreibgeschützt.");
  if (await isEncryptedPage(page)) throw new HttpError(409, "Die Datenbank liegt in einem verschlüsselten Bereich.");
}
// Disconnected: the records become normal ones, the link stays as a mark
// (refused syncs until the app connects again).
async function unlink(linkId: string) {
  await run("DELETE FROM device_calendar_items WHERE link_id=?", linkId);
  await run("UPDATE device_calendar_links SET unlinked_at=?,page_id=NULL,standby_of=NULL WHERE id=?", Date.now(), linkId);
}
// `link` brings the events of its merged calendars from now on; the records
// stay, its next events find them (adoptRecord).
async function takeOver(link: LinkRow) {
  const others = await all<{ id: string }>("SELECT id FROM device_calendar_links WHERE page_id=? AND id<>? AND unlinked_at IS NULL", link.page_id, link.id);
  for (const other of others) {
    await run("UPDATE device_calendar_items SET link_id=? WHERE link_id=?", link.id, other.id);
    await run("UPDATE device_calendar_links SET standby_of=? WHERE id=?", link.id, other.id);
  }
  await run("UPDATE device_calendar_links SET standby_of=NULL WHERE id=?", link.id);
}
// A merged calendar's sync that only waits: true while the link it points
// at still syncs.
async function waits(link: LinkRow, now: number) {
  if (!link.standby_of) return false;
  const lead = await one<LinkRow>("SELECT * FROM device_calendar_links WHERE id=? AND unlinked_at IS NULL", link.standby_of);
  return !!lead && lead.page_id === link.page_id && (lead.last_sync_at ?? 0) > now - STANDBY_AFTER_MS;
}

// The spaces a new calendar database can go into (#1887): those the person
// may write in, never an encrypted one. A sub-space with the names above it.
export type DeviceCalendarSpace = { id: string; name: string; private: boolean };
export async function deviceCalendarSpaces(user: Identity, workspaceId: string): Promise<DeviceCalendarSpace[]> {
  await requireMember(user, workspaceId, "editor");
  if (await isGuest(user, workspaceId)) throw new HttpError(403, "Keine Berechtigung.");
  const spaces = await all<Space & { encrypted?: number }>(`SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL ORDER BY ${SPACE_ORDER}`, workspaceId);
  const writable = new Set(await writableSpaceIds(user, workspaceId, spaces));
  const byId = new Map(spaces.map((s) => [s.id, s]));
  return spaces
    .filter((s) => writable.has(s.id) && !s.encrypted)
    .map((s) => {
      const names = [s.name];
      // Only names the person may read; at most as deep as sub-spaces go.
      for (let up = s.parent_id ? byId.get(s.parent_id) : undefined; up && writable.has(up.id) && names.length < 8; up = up.parent_id ? byId.get(up.parent_id) : undefined) names.unshift(up.name);
      return { id: s.id, name: names.join(" / "), private: s.visibility === "private" };
    });
}

// The space asked for, else the person's first private one. 409, not 404:
// the apps read a 404 as an instance without device calendars.
async function spaceFor(user: Identity, workspaceId: string, spaceId: string | null | undefined) {
  if (!spaceId) return (await privateSpace(user, workspaceId)).id;
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", spaceId, workspaceId);
  if (!space || !(await writableSpaceIds(user, workspaceId, [space])).length) throw new HttpError(409, "Bereich nicht gefunden.");
  await requirePlaintextSpace(space);
  return space.id;
}

async function createDatabase(user: Identity, workspaceId: string, source: z.infer<typeof syncInput>["source"], wanted: string | null | undefined) {
  const spaceId = await spaceFor(user, workspaceId, wanted);
  const title = `${source.title.trim() || ct("Kalender", "Calendar")}${source.deviceName.trim() ? ` (${source.deviceName.trim()})` : ""}`.slice(0, 300);
  const made = (await (await api).command(user, { action: "page.create", workspaceId, spaceId, title, kind: "database", databaseKind: "empty" }, true)) as { id: string };
  const setup = deviceCalendarSetup();
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(setup.fields), JSON.stringify(setup.views), made.id);
  await run("UPDATE pages SET icon=? WHERE id=?", "📅", made.id);
  return made.id;
}

async function touch(linkId: string, source: z.infer<typeof syncInput>["source"], now: number) {
  await run(
    "UPDATE device_calendar_links SET device_name=?,platform=?,title=?,color=?,account=?,last_sync_at=? WHERE id=?",
    source.deviceName,
    source.platform,
    source.title,
    source.color || null,
    source.account || null,
    now,
    linkId,
  );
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

  const lock = linkKey(user.id, source.deviceId, source.calendarId);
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
      const pageId = await createDatabase(writer, input.workspaceId, source, input.spaceId);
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
    // Merging and taking over change several links of this database.
    await lockFor(pageKey(database.id));
    link = (await linkOf())!;
    if (link.unlinked_at || link.page_id !== database.id) throw new HttpError(409, "Der Kalender wurde gerade geändert. Bitte erneut versuchen.");
    if (link.standby_of) {
      if (await waits(link, Date.now())) {
        await touch(link.id, source, Date.now());
        return { databaseId: database.id, created: 0, updated: 0, removed: 0, unchanged: events.size, databaseCreated: false };
      }
      await takeOver(link);
    }
    const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", database.id))!.fields) as Field[];
    const result: DeviceSyncResult = { databaseId: database.id, created: 0, updated: 0, removed: 0, unchanged: 0, databaseCreated };
    const items = new Map(
      (await all<{ uid: string; row_id: string; hash: string; start_ms: number; end_ms: number }>("SELECT uid,row_id,hash,start_ms,end_ms FROM device_calendar_items WHERE link_id=?", link.id)).map((item) => [item.uid, item]),
    );
    const now = Date.now();
    // Records whose id this device does not know, by their start: after
    // another device brought them (merged calendars).
    const unknown = new Map<number, string[]>();
    for (const item of items.values()) if (!events.has(item.uid)) unknown.set(item.start_ms, [...(unknown.get(item.start_ms) ?? []), item.uid]);
    const adoptRecord = async (uid: string, cells: Record<string, unknown>, startMs: number) => {
      for (const known of unknown.get(startMs) ?? []) {
        const item = items.get(known)!;
        const stored = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", item.row_id, database.id);
        if (!stored) continue;
        const before = JSON.parse(stored.cells) as Record<string, unknown>;
        if (![DEVICE_FIELDS.title, DEVICE_FIELDS.start, DEVICE_FIELDS.end].every((key) => (before[key] ?? "") === (cells[key] ?? ""))) continue;
        await run("UPDATE device_calendar_items SET uid=? WHERE link_id=? AND uid=?", uid, link!.id, known);
        unknown.set(startMs, unknown.get(startMs)!.filter((other) => other !== known));
        items.delete(known);
        items.set(uid, { ...item, uid });
        return;
      }
    };
    for (const [uid, { event, times }] of events) {
      const cells = eventCells(event, times);
      const hash = hashOf(cells);
      if (!items.has(uid)) await adoptRecord(uid, cells, times.startMs);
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
    await touch(link.id, source, now);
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
  // Merged (#1757): another of the person's devices brings the events into
  // this database, this one steps in.
  standby: boolean;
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
      standby: !!link.standby_of,
    });
  }
  return out;
}

// The colour the calendar has in Flowplan; only its owner's own link.
export async function setDeviceCalendarColor(user: Identity, raw: unknown) {
  const input = colorInput.parse(raw);
  if (user.apiScope && user.apiScope !== "write") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  const color = input.color?.toLowerCase() ?? null;
  // Merged calendars have one colour: every link of the database.
  const changed = await run(
    "UPDATE device_calendar_links SET custom_color=? WHERE user_id=? AND unlinked_at IS NULL AND page_id=(SELECT page_id FROM device_calendar_links WHERE user_id=? AND device_id=? AND calendar_id=? AND unlinked_at IS NULL)",
    color,
    user.id,
    user.id,
    input.deviceId,
    input.calendarId,
  );
  if (!changed.changes) throw new HttpError(404, "Nicht gefunden.");
  return { ok: true, customColor: color };
}

// "Zusammenführen" (#1757): the same calendar of two of the person's
// devices. The database of `into` stays; the other one goes to the trash and
// its link (with any merged into it before) waits behind the one of `into`.
export async function mergeDeviceCalendars(user: Identity, raw: unknown) {
  const input = mergeInput.parse(raw);
  if (user.apiScope && user.apiScope !== "write") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  await requireModule("calendar");
  return await transaction(async () => {
    for (const key of [linkKey(user.id, input.deviceId, input.calendarId), linkKey(user.id, input.into.deviceId, input.into.calendarId)].sort()) await lockFor(key);
    const find = async (at: { deviceId: string; calendarId: string }) => {
      const link = await one<LinkRow>("SELECT * FROM device_calendar_links WHERE user_id=? AND device_id=? AND calendar_id=? AND unlinked_at IS NULL", user.id, at.deviceId, at.calendarId);
      const page = link && (await linkedDatabase(link));
      if (!link || !page) throw new HttpError(404, "Nicht gefunden.");
      return { link, page };
    };
    const before = [await find(input), await find(input.into)];
    if (before[0].page.id === before[1].page.id) throw new HttpError(409, "Diese Kalender sind schon zusammengeführt.");
    for (const key of before.map(({ page }) => pageKey(page.id)).sort()) await lockFor(key);
    const from = await find(input),
      into = await find(input.into);
    if (from.page.id !== before[0].page.id || into.page.id !== before[1].page.id) throw new HttpError(409, "Der Kalender wurde gerade geändert. Bitte erneut versuchen.");
    if (from.link.workspace_id !== into.link.workspace_id) throw new HttpError(409, "Die Kalender liegen in verschiedenen Arbeitsbereichen.");
    await requireWritable(user, into.page);
    const lead = into.link.standby_of ?? into.link.id;
    const moved = await all<{ id: string }>("SELECT id FROM device_calendar_links WHERE page_id=? AND unlinked_at IS NULL", from.page.id);
    for (const link of moved) {
      await run("DELETE FROM device_calendar_items WHERE link_id=?", link.id);
      await run("UPDATE device_calendar_links SET page_id=?,standby_of=?,custom_color=? WHERE id=?", into.page.id, lead, into.link.custom_color, link.id);
    }
    await (await api).command(user, { action: "page.delete", pageId: from.page.id }, true);
    return { ok: true, databaseId: into.page.id, trashedDatabaseId: from.page.id };
  }, user);
}

// "Trennen": the database stays, as a normal one – or, of merged calendars,
// fed by the others.
export async function unlinkDeviceCalendar(user: Identity, raw: unknown) {
  const input = unlinkInput.parse(raw);
  if (user.apiScope && user.apiScope !== "write") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  return await transaction(async () => {
    await lockFor(linkKey(user.id, input.deviceId, input.calendarId));
    const link = await one<LinkRow>(
      "SELECT * FROM device_calendar_links WHERE user_id=? AND device_id=? AND calendar_id=? AND unlinked_at IS NULL",
      user.id,
      input.deviceId,
      input.calendarId,
    );
    if (!link) throw new HttpError(404, "Nicht gefunden.");
    const databaseId = link.page_id;
    if (databaseId) await lockFor(pageKey(databaseId));
    const next = !link.standby_of && (await one<LinkRow>("SELECT * FROM device_calendar_links WHERE page_id=? AND id<>? AND unlinked_at IS NULL ORDER BY COALESCE(last_sync_at,0) DESC LIMIT 1", databaseId, link.id));
    if (next) await takeOver(next);
    await unlink(link.id);
    return { ok: true, databaseId, databaseKept: !!databaseId };
  }, user);
}
