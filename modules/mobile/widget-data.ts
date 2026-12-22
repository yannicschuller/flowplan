// Shared widget access, view loading and calendar data used by the widget builders.
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { eq } from "drizzle-orm";
import { sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { calendarSyncMappingsTable } from "@/modules/platform/db-schema/calendar-sync-mappings";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { HttpError } from "@/modules/platform/http-error";
import { cellText } from "@/modules/shared/cell-text";
import { ct } from "@/modules/platform/content-locale";
import { calendarRange } from "@/modules/database-model/database-calendar";
import { queryDatabaseRows } from "@/modules/databases/database-query";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import { visibleFields } from "@/modules/record-access/visible-fields";
import { pageLocationHash } from "@/modules/ui/page-location";
import { occurrenceDates, parseRecurrence } from "@/modules/shared/recurrence";
import type { Field, Identity, Page, Row, View } from "@/modules/shared/types";
import { clip, pageAccess, untitled, type Access } from "./widget-page-access";
import { readablePages } from "@/modules/document-model/readable-pages";

// ---- Shared helpers ----

export const url = (pageId: string, rowId?: string | null) => `/${pageLocationHash({ pageId, ...(!!rowId && { rowId }) })}`;

export const parse = <T>(text: string | null | undefined, fallback: T): T => {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
};

const widgetNumber = z.union([z.number(), z.nan(), z.literal([Infinity, -Infinity])]);
export const isWidgetNumber = (value: Row["cells"][string]): value is number => widgetNumber.safeParse(value).success;

export const shift = (date: string, days: number) => Temporal.PlainDate.from(date).add({ days }).toString();

export type Context = { user: Identity; today: string; zone: string; now: number };

// A database's stored properties, views and settings.
export async function databaseOf(pageId: string) {
  const d = databasesTable;
  const [database] = await orm.select({ fields: d.fields, views: d.views, settings: d.settings }).from(d).where(eq(d.page_id, pageId)).limit(1);
  return database;
}

export async function requireAccess(user: Identity, pageId: string | null | undefined) {
  const access = await pageAccess(user, pageId);
  if (!access) throw new HttpError(404, ct("Seite nicht gefunden.", "Page not found."));
  return access;
}

// A page only as a status, never with content.
export const status = (a: Access) => (a.encrypted ? { encrypted: true as const } : { locked: true as const });

// The page's title as a heading: none for encrypted pages, and behind a PIN
// only the journal's own name (the sidebar shows it too).
export const headingOf = (a: Access, max = 40) =>
  a.encrypted || (a.locked && a.page.kind !== "journal") ? "" : clip(a.page.title || untitled(), max);

// A database with the rows of one view as the person sees them.
type Loaded = { page: Page; fields: Field[]; shown: Field[]; views: View[]; view: View; rows: Row[]; settings: unknown };

export type StoredWidgetRow = Omit<Row, "cells"> & { cells: string };
export const decodeWidgetRow = (row: StoredWidgetRow): Row => ({ ...row, cells: parse<Row["cells"]>(row.cells, {}) });

// The records come through modules/databases/database-query.ts: filtered, sorted and
// computed exactly as queryRows() over every visible record (no longer cut
// at 5,000 unordered records), the related databases read only where a
// rollup, progress or a relation sort needs them. `days`: a calendar's
// first and last day – only records whose start or end may lie near them,
// or that repeat, are read.
export async function loadView(user: Identity, page: Page, viewKey?: string, now = new Date(), days?: { first: string; last: string }): Promise<Loaded> {
  if (page.kind !== "database") throw new HttpError(400, ct("Keine Datenbank.", "Not a database."));
  const raw = await databaseOf(page.id);
  if (!raw) throw new HttpError(404, ct("Datenbank nicht gefunden.", "Database not found."));
  const fields = parse<Field[]>(raw.fields, []);
  const views = parse<View[]>(raw.views, []);
  const view: View =
    (viewKey ? views.find((v) => v.id === viewKey) : views.find((v) => v.default) || views.find((v) => v.type !== "form")) ||
    { id: "", name: "", type: "table", filters: [], sorts: [] };
  if (viewKey && view.id !== viewKey) throw new HttpError(404, ct("Ansicht nicht gefunden.", "View not found."));
  const shown = await visibleFields(user, page, fields);
  const within = days ? calendarWindow(shown, view, days) : undefined;
  const { rows } = await queryDatabaseRows(user, page, fields, view, { now, ...(within && { within }) });
  return { page, fields, shown, views, view, rows, settings: parse(raw.settings, undefined) };
}
// Records a calendar may show on the days `first`…`last`: a start or end
// within two days of them (a timed entry's day depends on the time zone,
// one without an end lasts an hour), a range around them, or a repeating
// one. Only for stored date properties (a formula's date is computed).
// The exact check stays with sourceEvents().
export function calendarWindow(fields: Field[], view: View, days: { first: string; last: string }) {
  const { start, end } = scheduleFields(fields, view);
  if (!start || start.type !== "date" || (end && end.type !== "date")) return undefined;
  const from = shift(days.first, -2),
    // Below the day after: "2026-05-03T10:00Z" < "2026-05-04".
    until = shift(days.last, 3);
  const cell = sql.jsonKey("cells");
  return end
    ? { sql: `recurrence<>'' OR (${cell}<? AND COALESCE(NULLIF(${cell},''),${cell})>=?)`, params: [start.id, until, end.id, start.id, from] }
    : { sql: `recurrence<>'' OR (${cell}<? AND ${cell}>=?)`, params: [start.id, until, start.id, from] };
}

export const rowTitle = (loaded: Pick<Loaded, "fields" | "shown">, row: Row) => {
  const first = loaded.fields[0];
  return first && loaded.shown.includes(first) ? clip(cellText(row.cells[first.id])) || untitled() : untitled();
};

// ---- 3. Today / calendar and 11. Meeting now ----

type CalendarSource = { pageId: string; viewId: string; name: string; database: string; synced: string | null };

// Calendar and timeline views of readable databases, and the views synced
// with a Google or Microsoft 365 calendar.
export async function calendarSourceList(user: Identity, limit = 60): Promise<CalendarSource[]> {
  const synced = new Map(
    (
      await orm
        .select({ page_id: calendarSyncMappingsTable.page_id, view_id: calendarSyncMappingsTable.view_id, calendar_name: calendarSyncMappingsTable.calendar_name })
        .from(calendarSyncMappingsTable)
        .where(eq(calendarSyncMappingsTable.user_id, user.id))
    ).map((m) => [`${m.page_id}:${m.view_id}`, m.calendar_name]),
  );
  const out: CalendarSource[] = [];
  for (const page of await readablePages(user, ["database"], 400)) {
    if (page.pinLocked || page.encrypted) continue;
    const raw = await databaseOf(page.id);
    const fields = parse<Field[]>(raw?.fields, []);
    for (const view of parse<View[]>(raw?.views, [])) {
      const key = `${page.id}:${view.id}`;
      if (!synced.has(key) && view.type !== "calendar" && view.type !== "timeline") continue;
      if (!scheduleFields(fields, view).start) continue;
      out.push({ pageId: page.id, viewId: view.id, name: clip(view.name, 40), database: clip(page.title || untitled(), 40), synced: synced.get(key) || null });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export type WidgetEvent = {
  title: string;
  day: string;
  start: string;
  end: string;
  timed: boolean;
  startMs: number | null;
  endMs: number | null;
  pageId: string;
  rowId: string;
  calendar: string;
  url: string;
};

export const zonedDay = (ms: number, zone: string) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDate().toString();

// Entries of one calendar source on the given days (repeating ones too);
// `after` (epoch ms): timed ones that ended by then are left out before
// they count toward the 200.
export async function sourceEvents(user: Identity, src: { pageId: string; viewId?: string }, days: string[], zone: string, label?: string, after?: number): Promise<WidgetEvent[]> {
  const access = await pageAccess(user, src.pageId);
  if (!access || access.locked || access.encrypted || access.page.kind !== "database") return [];
  let loaded: Loaded;
  try {
    loaded = await loadView(user, access.page, src.viewId, undefined, days.length ? { first: days[0], last: days[days.length - 1] } : undefined);
  } catch {
    return [];
  }
  const view = { ...loaded.view };
  const { start } = scheduleFields(loaded.shown, view);
  if (!start) return [];
  view.dateField = start.id;
  const events: WidgetEvent[] = [];
  const first = days[0],
    last = days[days.length - 1];
  for (const row of loaded.rows) {
    const range = calendarRange(row, loaded.shown, view, zone);
    if (!range) continue;
    const rule = parseRecurrence(row.recurrence);
    const startDay = range.timed ? zonedDay(range.startMs, zone) : range.start;
    const endDay = range.timed ? zonedDay(Math.max(range.startMs, range.endMs - 1), zone) : range.end;
    const occurrences: { from: string; shiftDays: number }[] = [];
    if (startDay <= last && endDay >= first) occurrences.push({ from: startDay, shiftDays: 0 });
    if (rule) {
      const length = Temporal.PlainDate.from(startDay).until(endDay, { largestUnit: "days" }).days;
      for (const d of occurrenceDates(startDay, rule, shift(first, -length), last, 60))
        if (d !== startDay && shift(d, length) >= first && d <= last)
          occurrences.push({ from: d, shiftDays: Temporal.PlainDate.from(startDay).until(d, { largestUnit: "days" }).days });
    }
    for (const o of occurrences) {
      const startMs = range.timed
        ? Temporal.Instant.fromEpochMilliseconds(range.startMs).toZonedDateTimeISO(zone).add({ days: o.shiftDays }).epochMilliseconds
        : null;
      const endMs = range.timed ? startMs! + (range.endMs - range.startMs) : null;
      if (after !== undefined && endMs !== null && endMs <= after) continue;
      for (const d of days) {
        const covered = range.timed ? zonedDay(startMs!, zone) <= d && d <= zonedDay(Math.max(startMs!, endMs! - 1), zone) : o.from <= d && d <= shift(o.from, Temporal.PlainDate.from(startDay).until(endDay, { largestUnit: "days" }).days);
        if (!covered) continue;
        events.push({
          title: rowTitle(loaded, row),
          day: d,
          start: range.timed ? new Date(startMs!).toISOString() : o.from,
          end: range.timed ? new Date(endMs!).toISOString() : shift(o.from, Temporal.PlainDate.from(startDay).until(endDay, { largestUnit: "days" }).days),
          timed: range.timed,
          startMs,
          endMs,
          pageId: access.page.id,
          rowId: row.id,
          calendar: clip(label || access.page.title || untitled(), 40),
          url: url(access.page.id, row.id),
        });
        // A multi-day entry shows once, on its first day in the range.
        break;
      }
    }
    if (events.length >= 200) break;
  }
  return events;
}

type ChosenSource = { pageId: string; viewId?: string; label: string | undefined };

export async function chosenSources(user: Identity, sources: { pageId: string; viewId?: string }[]): Promise<ChosenSource[]> {
  if (sources.length) return sources.map((s) => ({ ...s, label: undefined }));
  return (await calendarSourceList(user, 20)).map((s) => ({ pageId: s.pageId, viewId: s.viewId, label: s.synced || s.database }));
}
