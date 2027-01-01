// What the "Kalender-Sync" dialog of a database (components/calendar-sync-dialog.tsx)
// and Settings → Kalender & Issues show of the person's calendar sync
// (lib/calendar-sync.ts → calendarSyncStatus), as plain data so it can be
// tested without React (#964).
import type { Field, View } from "./types";

export type CalendarSyncProvider = "google" | "microsoft" | "caldav";
export type CalendarSyncMapping = {
  id: string;
  connectionId: string;
  pageId: string;
  pageTitle: string;
  // The database is in the trash: the sync waits, and can still be ended.
  pageDeleted: boolean;
  viewId: string;
  viewName: string;
  // The view was deleted or has no date any more.
  viewMissing: boolean;
  calendarId: string;
  calendarName: string;
  lastSyncAt: number | null;
  lastError: string | null;
  failures: number;
  nextAt: number;
  events: number;
  // Records of the view the last run left out, by reason (#965).
  unsynced: Partial<Record<UnsyncedReason, number>>;
  // A run is under way, and how many of its changes are done (null: not
  // known yet).
  syncing?: { done: number | null; total: number | null } | null;
};
export type UnsyncedReason = "no-start" | "invalid-date";
// `sync` false: an account connected for booking pages only (#1666); it is
// signed in to once more before a view is synced with it.
export type CalendarSyncStatus = {
  providers: { id: CalendarSyncProvider; configured: boolean }[];
  connections: { id: string; provider: CalendarSyncProvider; account: string; lastError: string | null; createdAt: number; sync?: boolean }[];
  mappings: CalendarSyncMapping[];
  // The person's calendars by iCal link (#1924, lib/ical-calendars.ts), in
  // the settings and the wizard; never the link itself, only its host.
  subscriptions?: IcalSubscriptionView[];
};
export type IcalSubscriptionView = { id: string; name: string; color: string | null; host: string; workspaceId: string; workspace: string; state: "ok" | "pending" | "failed" };

// Views that have a date: their own date property or the first one.
export const datedViews = (fields: Field[], views: View[]) =>
  views.filter((v) => (v.dateField ? fields.some((f) => f.id === v.dateField && f.type === "date") : fields.some((f) => f.type === "date")));

// A calendar's id as listed and as stored: CalDAV addresses are kept with a
// trailing slash (lib/calendar-sync.ts → davCalendar).
export const sameCalendar = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

// How many records of the view the last run left out.
export const unsyncedCount = (m: Pick<CalendarSyncMapping, "unsynced">) => Object.values(m.unsynced || {}).reduce((sum, n) => sum + (n || 0), 0);

// "ok", "error" (the last run failed and the next waits) or "paused" (the
// database is in the trash or the view is gone: no run until it is moved).
export function mappingState(m: CalendarSyncMapping): "ok" | "error" | "paused" {
  if (m.pageDeleted || m.viewMissing) return "paused";
  return m.lastError ? "error" : "ok";
}

// How a sync ended that began with `before` (the answer of
// /api/calendar-sync/run); null: it has not ended yet – or was cut off, then
// the next ten-minute round goes on with it.
export function syncEnd(before: Pick<CalendarSyncMapping, "lastSyncAt" | "failures">, now: CalendarSyncMapping | undefined): "done" | "failed" | "ended" | null {
  if (!now) return "ended";
  if (now.syncing || (now.lastSyncAt === before.lastSyncAt && now.failures === before.failures)) return null;
  return now.failures ? "failed" : "done";
}

// The view the dialog starts with: one that is synced already, so its
// controls are in sight, otherwise the first calendar view, otherwise the
// first view with a date.
export function initialSyncView(status: CalendarSyncStatus | null, pageId: string, fields: Field[], views: View[]) {
  const dated = datedViews(fields, views);
  const synced = status?.mappings.find((m) => m.pageId === pageId && !m.viewMissing && dated.some((v) => v.id === m.viewId));
  return synced?.viewId || dated.find((v) => v.type === "calendar")?.id || dated[0]?.id || "";
}

// Everything the dialog decides from the status and its choices.
export function syncDialogState(input: {
  status: CalendarSyncStatus;
  pageId: string;
  fields: Field[];
  views: View[];
  viewId: string;
  connectionId: string;
  calendarId: string;
}) {
  const { status, pageId, fields, views, viewId, connectionId, calendarId } = input;
  const dated = datedViews(fields, views);
  // Every sync of this database, whichever view it belongs to – also one of
  // a deleted view, which the view picker cannot show.
  const here = status.mappings.filter((m) => m.pageId === pageId);
  const mapping = here.find((m) => m.viewId === viewId && !m.viewMissing) || null;
  // The chosen calendar synced with another view, here or in another database.
  const taken =
    (calendarId &&
      status.mappings.find((m) => m.connectionId === connectionId && sameCalendar(m.calendarId, calendarId) && !(m.pageId === pageId && m.viewId === viewId))) ||
    null;
  return { dated, here, mapping, taken };
}
