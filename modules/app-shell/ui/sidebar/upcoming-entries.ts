// The entries of the sidebar's "upcoming" section (upcoming-section.tsx):
// meetings and calendar events merged in time order.
import { meetingListed, meetingLive } from "@/modules/scheduling/sidebar-month";
import { meetingHash } from "@/modules/calls/meeting-rules";
import type { MeetingListItem } from "@/modules/calls/meetings";

export type DayEvent = { title: string; day: string; start: string; end: string; timed: boolean; url?: string };
// One entry: a meeting or an event, with when it starts (ms) and where it opens.
export type UpcomingEntry = { key: string; title: string; at: number; timed: boolean; live: boolean; meeting: boolean; hash: string };

// Meetings still to come or running, and events not over yet, earliest first.
export function upcomingEntries(meetings: readonly MeetingListItem[], events: readonly DayEvent[], now: number, today: string): UpcomingEntry[] {
  const entries: UpcomingEntry[] = [];
  for (const m of meetings)
    if (meetingListed(m, now)) entries.push({ key: `m:${m.id}:${m.start}`, title: m.title, at: m.start, timed: true, live: meetingLive(m, now), meeting: true, hash: meetingHash(m.id) });
  events.forEach((e, n) => {
    const start = e.timed ? Date.parse(e.start) : new Date(`${e.day}T00:00:00`).getTime();
    const over = e.timed ? Date.parse(e.end) <= now : e.day < today;
    if (over || Number.isNaN(start) || !e.url) return;
    entries.push({ key: `e:${n}:${e.url}`, title: e.title, at: start, timed: e.timed, live: e.timed && start <= now, meeting: false, hash: `#${e.url.replace(/^\/?#?/, "")}` });
  });
  return entries.sort((a, b) => a.at - b.at || Number(a.timed) - Number(b.timed));
}
