// The small month of the sidebar's Calendar tab (#1082,
// components/sidebar-calendar.tsx): the weeks of a month as rows of seven
// days (YYYY-MM-DD, null outside the month), starting on Monday or Sunday
// as the language does (lib/i18n.ts weekStart).
import type { CalendarTick } from "./calendar-tick";
import { monthWeeks, type WeekStart } from "./date-grid";

export type MonthGrid = { year: number; month: number; weeks: (string | null)[][] };

const pad = (n: number) => String(n).padStart(2, "0");

// month: 1 … 12. The weeks of the shared date pickers (lib/date-grid.ts,
// #1137), the days of the months around as gaps.
export function monthGrid(year: number, month: number, weekStart: WeekStart = "monday"): MonthGrid {
  const weeks = monthWeeks(`${year}-${pad(month)}`, weekStart).map((week) => week.map((cell) => (cell.outside ? null : cell.day)));
  return { year, month, weeks };
}
// The month before or after (step -1 / 1).
export function shiftMonth(year: number, month: number, step: number): { year: number; month: number } {
  const at = year * 12 + (month - 1) + step;
  return { year: Math.floor(at / 12), month: (at % 12) + 1 };
}
// The weekday names' order: 0 = Sunday … 6 = Saturday.
export const weekdayOrder = (weekStart: "monday" | "sunday") => (weekStart === "sunday" ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0]);
// A local day (YYYY-MM-DD) of a moment in the browser's time zone.
export function dayOf(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
// Whether a meeting is on now or its call has started: "Join now".
// `callRunning` (#1126): this occurrence's call runs (people are in it) –
// also before its start and past its planned end; `call` (older servers):
// the meeting's call runs. A whole-day meeting (#1901, `day`) has no call.
type ListedMeeting = { status: string; start: number; end: number; call?: boolean; callRunning?: boolean; allDay?: boolean; day?: string };
export const meetingLive = (m: ListedMeeting, now: number) => m.status === "scheduled" && !m.allDay && (!!(m.callRunning ?? m.call) || (m.start <= now && now < m.end));
// Whether a scheduled meeting is still listed: before its end, or while its
// call runs past it (#1126).
export const meetingListed = (m: ListedMeeting, now: number) => m.status === "scheduled" && (m.end > now || !!m.callRunning);

// The agenda of the Calendar tab: the events of the calendars and the
// scheduled meetings of the next days in one list per day, all-day entries
// first, then by their start. A meeting whose call runs on (#1126) stays
// on today. `external` and the task's fields (#1924) go through as they are.
// `tone` picks the colour bar: the meetings' own, or one of the
// chart colours by the calendar's name (the same calendar, the same colour).
// An event of an iCal link (its calendar and key), or one of My tasks.
export type AgendaExtras = { type?: "event" | "task"; external?: { calendar: string; key: string }; pageId?: string; rowId?: string | null; tick?: CalendarTick };
export type AgendaEvent = { title: string; day: string; start: string; end: string; timed: boolean; calendar?: string; url?: string; color?: string } & AgendaExtras;
export type AgendaMeeting = ListedMeeting & { id: string; title: string };
export type AgendaEntry = {
  key: string;
  title: string;
  timed: boolean;
  start: number | null;
  end: number | null;
  source: string;
  tone: "meeting" | 1 | 2 | 3 | 4 | 5;
  // A device calendar's own colour (#1737), instead of the tone.
  color?: string;
  url?: string;
  meeting?: AgendaMeeting;
  // An event as the calendars answered it (#1924).
  event?: AgendaEvent;
};
// The time a timed entry shows on `day`, as on the page "Alle Kalender"
// (components/database-calendar.tsx): its start on the day it starts, its
// end ("bis …") on the later day it ends – midnight ends the day before –,
// neither on a day in between. A meeting whose call runs on past the day it
// ended keeps its start.
export function entryTime(entry: Pick<AgendaEntry, "start" | "end">, day: string): { at: "start" | "end"; ms: number } | null {
  const start = entry.start!,
    end = Math.max(start, entry.end ?? start);
  const last = dayOf(Math.max(start, end - 1));
  if (dayOf(start) >= day || last < day) return { at: "start", ms: start };
  return last === day ? { at: "end", ms: end } : null;
}
export type AgendaDay = { day: string; entries: AgendaEntry[] };

export function sourceTone(name: string): 1 | 2 | 3 | 4 | 5 {
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return ((hash % 5) + 1) as 1 | 2 | 3 | 4 | 5;
}

// days: the days of the agenda in order (today first).
export function agendaDays(input: { days: string[]; events: AgendaEvent[]; meetings: AgendaMeeting[]; now: number }): AgendaDay[] {
  const { days, events, meetings, now } = input;
  const byDay = new Map<string, AgendaEntry[]>(days.map((d) => [d, []]));
  events.forEach((e, n) => {
    const timed = e.timed && Number.isFinite(Date.parse(e.start));
    byDay.get(e.day)?.push({
      key: `e:${e.url ?? ""}:${e.day}:${n}`,
      title: e.title,
      timed,
      start: timed ? Date.parse(e.start) : null,
      end: timed ? Date.parse(e.end) : null,
      source: e.calendar ?? "",
      tone: sourceTone(e.calendar ?? ""),
      ...(e.color ? { color: e.color } : {}),
      url: e.url,
      event: e,
    });
  });
  for (const m of meetings) {
    if (!meetingListed(m, now)) continue;
    const live = meetingLive(m, now);
    const day = live && dayOf(m.start) < days[0] ? days[0] : (m.day ?? dayOf(m.start));
    byDay.get(day)?.push({ key: `m:${m.id}:${m.start}`, title: m.title, timed: !m.allDay, start: m.start, end: m.end, source: "", tone: "meeting", meeting: m });
  }
  return days.map((day) => ({
    day,
    entries: byDay.get(day)!.sort((a, b) => Number(a.timed) - Number(b.timed) || (a.start ?? 0) - (b.start ?? 0) || a.title.localeCompare(b.title)),
  }));
}
