// "Alle Kalender" (#1738, modules/screens/ui/all-calendars.tsx): the entries of
// every calendar of a workspace for the days shown,
//
//   POST /api/home/calendars  { workspaceId, from, to, zone, hidden: [pageId] }
//
// from the sources the sidebar's agenda mixes (modules/home/home-widgets.ts): the
// calendar and timeline views of its databases and synced calendars, read
// with the same functions – so with the person's permissions, nothing of
// pages behind a PIN or of encrypted spaces. One calendar per database (its
// views' entries, each once). Only the days asked for are read, at most a
// month's grid, and hidden calendars not at all; `capped` says that some
// entries were left out. The scheduled meetings come from their own list
// (GET /api/scheduling/meetings).
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { ct } from "@/modules/platform/content-locale";
import { deviceCalendarColors } from "@/modules/record-access/device-calendar-records";
import { calendarSourceList, sourceEvents, widgetContext } from "@/modules/mobile/mobile-widgets";
import { requireMember } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";

// Six weeks, as the month's grid shows them.
export const ALL_CALENDARS_DAYS = 42;
// Calendar views read, entries of one view and of the whole answer.
export const ALL_CALENDARS_SOURCES = 60;
export const ALL_CALENDARS_PER_SOURCE = 400;
export const ALL_CALENDARS_EVENTS = 1500;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const allCalendarsInput = z.object({
  workspaceId: z.uuid(),
  from: day,
  to: day,
  zone: z.string().max(100).optional(),
  hidden: z.array(z.uuid()).max(500).default([]),
});

export type AllCalendarsEvent = { id: string; title: string; start: string; end: string; timed: boolean; pageId: string; rowId: string };
export type AllCalendars = {
  from: string;
  to: string;
  // `color`: a device calendar's own (#1737).
  calendars: { id: string; name: string; color?: string }[];
  events: AllCalendarsEvent[];
  capped: boolean;
};

const badRange = () => new HttpError(400, "Ungültiger Zeitraum.");
// Every day from the first to the last, both included.
export function daysBetween(from: string, to: string): string[] {
  let first: Temporal.PlainDate, count: number;
  try {
    first = Temporal.PlainDate.from(from);
    count = first.until(Temporal.PlainDate.from(to), { largestUnit: "days" }).days + 1;
  } catch {
    throw badRange();
  }
  if (count < 1 || count > ALL_CALENDARS_DAYS) throw badRange();
  return Array.from({ length: count }, (_, i) => first.add({ days: i }).toString());
}

export async function allCalendars(user: Identity, body: Parameters<typeof allCalendarsInput.parse>[0]): Promise<AllCalendars> {
  const input = allCalendarsInput.parse(body);
  const days = daysBetween(input.from, input.to);
  await requireMember(user, input.workspaceId);
  if (!allow(`all-calendars:${user.id}`, 120, 60_000))
    throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
  const { zone } = widgetContext(user, input.from, input.zone);
  const hidden = new Set(input.hidden.map((id) => id.toLowerCase()));
  const found = await calendarSourceList(user, ALL_CALENDARS_SOURCES + 1, input.workspaceId);
  const sources = found.slice(0, ALL_CALENDARS_SOURCES);
  let capped = found.length > sources.length;
  const colors = await deviceCalendarColors(sources.map((s) => s.pageId));
  const calendars = new Map<string, AllCalendars["calendars"][number]>();
  // A record two views show is one entry, also when only one of them knows
  // the end: then with the entered end.
  const events = new Map<string, AllCalendarsEvent>();
  const open = new Set<string>();
  for (const source of sources) {
    const color = colors.get(source.pageId);
    calendars.set(source.pageId, { id: source.pageId, name: source.database, ...(color && { color }) });
    if (hidden.has(source.pageId.toLowerCase())) continue;
    if (events.size >= ALL_CALENDARS_EVENTS) {
      capped = true;
      continue;
    }
    const entries = await sourceEvents(user, { pageId: source.pageId, viewId: source.viewId }, days, zone, undefined, undefined, ALL_CALENDARS_PER_SOURCE + 1);
    if (entries.length > ALL_CALENDARS_PER_SOURCE) capped = true;
    for (const e of entries.slice(0, ALL_CALENDARS_PER_SOURCE)) {
      const id = `${e.rowId}:${e.start}`;
      const there = events.get(id);
      if (there) {
        if (open.has(id) && !e.openEnd) {
          there.end = e.end;
          open.delete(id);
        }
        continue;
      }
      if (events.size >= ALL_CALENDARS_EVENTS) {
        capped = true;
        break;
      }
      if (e.openEnd) open.add(id);
      events.set(id, { id, title: e.title, start: e.start, end: e.end, timed: e.timed, pageId: e.pageId, rowId: e.rowId });
    }
  }
  return { from: input.from, to: input.to, calendars: [...calendars.values()], events: [...events.values()], capped };
}
