// What the "Kalender-Sync" dialog of a database (modules/calendar/ui/calendar-sync-dialog.tsx)
// and Settings → Kalender & Issues show of the person's calendar sync
// (modules/calendar/calendar-sync.ts → calendarSyncStatus), as plain data so it can be
// tested without React (#964).
import type { Field, View } from "@/modules/shared/types";

// Google and Microsoft sign in with OAuth; CalDAV with an app password.
export const oauthProviders = ["google", "microsoft"] as const;
export const calendarProviders = [...oauthProviders, "caldav"] as const;
export type CalendarSyncProvider = (typeof calendarProviders)[number];
export type CalendarInfo = { id: string; name: string; primary: boolean; color?: string };
export const providerName = (provider: string) => (provider === "google" ? "Google Calendar" : provider === "caldav" ? "CalDAV" : "Microsoft Outlook / 365");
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
};
// Why a record of the view stays out of the calendar (#965): shown in the
// sync status, never skipped silently. A record without any date is simply
// not an event.
export type UnsyncedReason = "no-start" | "invalid-date";
// `sync` false: an account connected for booking pages only (#1666); it is
// signed in to once more before a view is synced with it.
export type CalendarSyncStatus = {
  providers: { id: CalendarSyncProvider; configured: boolean }[];
  connections: { id: string; provider: CalendarSyncProvider; account: string; lastError: string | null; createdAt: number; sync?: boolean }[];
  mappings: CalendarSyncMapping[];
};

// Views that have a date: their own date property or the first one.
export const datedViews = (fields: Field[], views: View[]) =>
  views.filter((v) => (v.dateField ? fields.some((f) => f.id === v.dateField && f.type === "date") : fields.some((f) => f.type === "date")));

// A calendar's id as listed and as stored: CalDAV addresses are kept with a
// trailing slash (modules/calendar/calendar-sync.ts → davCalendar).
export const sameCalendar = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

// How many records of the view the last run left out.
export const unsyncedCount = (m: Pick<CalendarSyncMapping, "unsynced">) => Object.values(m.unsynced || {}).reduce((sum, n) => sum + (n || 0), 0);

// "ok", "error" (the last run failed and the next waits) or "paused" (the
// database is in the trash or the view is gone: no run until it is moved).
export function mappingState(m: CalendarSyncMapping): "ok" | "error" | "paused" {
  if (m.pageDeleted || m.viewMissing) return "paused";
  return m.lastError ? "error" : "ok";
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
