// The requests of the sidebar's Calendar tab for today (components/
// sidebar-calendar.tsx): today's events from the start page's calendar
// widget and the next week's scheduled meetings. Also asked for ahead when
// the pointer rests on the tab (components/sidebar-tab-preload.ts,
// lib/tab-prefetch.ts): both sides build the same keys here.
import { api } from "./ui";
import { localDay, localZone } from "./home/format";
import { prefetchedOr, tabPrefetch } from "@/lib/tab-prefetch";
import type { MeetingListItem } from "./scheduling/meeting-format";

export type DayEvent = { title: string; day: string; start: string; end: string; timed: boolean; calendar?: string; url?: string };
export type WidgetAnswer = { widgets: { id: string; ok: boolean; data?: { items?: DayEvent[]; calendars?: number } }[] };

const DAY_MS = 86_400_000;
// The meetings of the next week.
export const MEETING_DAYS = 7;

function todayEventsAsk(workspaceId: string) {
  const body = {
    workspaceId,
    today: localDay(),
    zone: localZone(),
    widgets: [{ id: "sidebar-today", kind: "calendar", config: { range: "today", tasks: false, max: 10 } }],
  };
  return { key: `sidebar-calendar:${JSON.stringify(body)}`, load: () => api<WidgetAnswer>("/api/home/data", body) };
}
function meetingsAsk(workspaceId: string) {
  const from = new Date().setHours(0, 0, 0, 0);
  const url = `/api/scheduling/meetings?${new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(from + MEETING_DAYS * DAY_MS) })}`;
  return { key: url, load: () => api<{ meetings: MeetingListItem[] }>(url) };
}

// Asked for ahead (nothing twice while one is fresh or on its way).
export function prefetchSidebarCalendar(workspaceId: string, meetings: boolean) {
  const events = todayEventsAsk(workspaceId);
  void tabPrefetch.prefetch(events.key, events.load).catch(() => {});
  if (meetings) {
    const list = meetingsAsk(workspaceId);
    void tabPrefetch.prefetch(list.key, list.load).catch(() => {});
  }
}

// The tab's own requests: the answer asked for ahead when there is a fresh
// one (only for its first load), else the server.
export function todayEvents(workspaceId: string, ahead: boolean) {
  const { key, load } = todayEventsAsk(workspaceId);
  return ahead ? prefetchedOr(key, load) : load();
}
export function weekMeetings(workspaceId: string, ahead: boolean) {
  const { key, load } = meetingsAsk(workspaceId);
  return ahead ? prefetchedOr(key, load) : load();
}
