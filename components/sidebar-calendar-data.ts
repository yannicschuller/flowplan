// The requests of the sidebar's Calendar tab (components/
// sidebar-calendar.tsx): the next week's events from the start page's
// calendar widget and the next week's scheduled meetings, its agenda. Also asked for ahead when
// the pointer rests on the tab (components/sidebar-tab-preload.ts,
// lib/tab-prefetch.ts): both sides build the same keys here.
import { api } from "./ui";
import { localDay, localZone } from "./home/format";
import { prefetchedOr, tabPrefetch } from "@/lib/tab-prefetch";
import type { AgendaEvent } from "@/lib/sidebar-month";
import type { MeetingListItem } from "./scheduling/meeting-format";

export type DayEvent = AgendaEvent;
export type WidgetAnswer = { widgets: { id: string; ok: boolean; data?: { items?: DayEvent[]; calendars?: number; total?: number; stale?: string[]; pending?: boolean } }[] };

// The person's dated tasks from documents among the events (#1924); records
// are there through their calendars. More than the widget lists.
export const AGENDA_CONFIG = { tasks: "documents", max: 40 } as const;

const DAY_MS = 86_400_000;
// The agenda's days (today and the six after it): events and meetings.
export const AGENDA_DAYS = 7;
export const MEETING_DAYS = AGENDA_DAYS;

function agendaEventsAsk(workspaceId: string) {
  const body = {
    workspaceId,
    today: localDay(),
    zone: localZone(),
    widgets: [{ id: "sidebar-agenda", kind: "calendar", config: { range: "week", ...AGENDA_CONFIG } }],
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
  const events = agendaEventsAsk(workspaceId);
  void tabPrefetch.prefetch(events.key, events.load).catch(() => {});
  if (meetings) {
    const list = meetingsAsk(workspaceId);
    void tabPrefetch.prefetch(list.key, list.load).catch(() => {});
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
