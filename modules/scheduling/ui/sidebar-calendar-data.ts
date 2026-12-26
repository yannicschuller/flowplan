// The requests of the sidebar's Calendar tab (modules/scheduling/ui/
// sidebar-calendar.tsx): the next week's events from the start page's
// calendar widget and the next week's scheduled meetings, its agenda. Also asked for ahead when
// the pointer rests on the tab (modules/app-shell/ui/sidebar-tab-preload.ts,
// modules/ui/tab-prefetch.ts): both sides build the same keys here.
import { api } from "@/modules/ui/ui/ui";
import { localDay, localZone } from "@/modules/ui/ui/format";
import { prefetchedOr, tabPrefetch } from "@/modules/ui/tab-prefetch";
import type { MeetingListItem } from "@/modules/calls/meetings";

export type DayEvent = { title: string; day: string; start: string; end: string; timed: boolean; calendar?: string; url?: string; color?: string };
export type WidgetAnswer = { widgets: { id: string; ok: boolean; data?: { items?: DayEvent[]; calendars?: number; total?: number } }[] };

const DAY_MS = 86_400_000;
// The agenda's days (today and the six after it): events and meetings.
export const AGENDA_DAYS = 7;
export const MEETING_DAYS = AGENDA_DAYS;

function agendaEventsAsk(workspaceId: string) {
  const body = {
    workspaceId,
    today: localDay(),
    zone: localZone(),
    widgets: [{ id: "sidebar-agenda", kind: "calendar", config: { range: "week", tasks: false, max: 10 } }],
  };
  return { key: `sidebar-calendar:${JSON.stringify(body)}`, load: () => api<WidgetAnswer>("/api/home/data", body) };
}
function meetingsAsk(workspaceId: string) {
  const from = new Date().setHours(0, 0, 0, 0);
  const url = `/api/scheduling/meetings?${new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(from + MEETING_DAYS * DAY_MS) })}`;
  return { key: url, load: () => api<{ meetings: MeetingListItem[] }>(url) };
}

// A request asked for ahead that failed: the cache drops it and the tab asks
// again itself when it opens, which reports its own failure (no message on hover).
function prefetchFailed() {
  return "prefetch-failed" as const;
}

// Asked for ahead (nothing twice while one is fresh or on its way).
export function prefetchSidebarCalendar(workspaceId: string, meetings: boolean) {
  const events = agendaEventsAsk(workspaceId);
  tabPrefetch.prefetch(events.key, events.load).catch(prefetchFailed);
  if (meetings) {
    const list = meetingsAsk(workspaceId);
    tabPrefetch.prefetch(list.key, list.load).catch(prefetchFailed);
  }
}

// The tab's own requests: the answer asked for ahead when there is a fresh
// one (only for its first load), else the server.
export function agendaEvents(workspaceId: string, ahead: boolean) {
  const { key, load } = agendaEventsAsk(workspaceId);
  return ahead ? prefetchedOr(key, load) : load();
}
export function weekMeetings(workspaceId: string, ahead: boolean) {
  const { key, load } = meetingsAsk(workspaceId);
  return ahead ? prefetchedOr(key, load) : load();
}
