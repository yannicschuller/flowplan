// The small month of the sidebar's Calendar tab (#1082,
// modules/scheduling/ui/sidebar-calendar.tsx): the weeks of a month as rows of seven
// days (YYYY-MM-DD, null outside the month), starting on Monday or Sunday
// as the language does (modules/i18n/i18n.ts weekStart).
import { monthWeeks, type WeekStart } from "@/modules/shared/date-grid";

export type MonthGrid = { year: number; month: number; weeks: (string | null)[][] };

const pad = (n: number) => String(n).padStart(2, "0");

// month: 1 … 12. The weeks of the shared date pickers (modules/shared/date-grid.ts,
// #1137), the days of the months around as gaps.
export function monthGrid(year: number, month: number, weekStart: WeekStart = "monday"): MonthGrid {
  const weeks = monthWeeks(`${year}-${pad(month)}`, weekStart).map((week) => week.map((cell) => (cell.outside ? null : cell.day)));
  return { year, month, weeks };
}
// The month before or after (step -1 / 1).
export function shiftMonth(year: number, month: number, step: number) {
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
// the meeting's call runs.
type ListedMeeting = { status: string; start: number; end: number; call?: boolean; callRunning?: boolean };
export const meetingLive = (m: ListedMeeting, now: number) => m.status === "scheduled" && (!!(m.callRunning ?? m.call) || (m.start <= now && now < m.end));
// Whether a scheduled meeting is still listed: before its end, or while its
// call runs past it (#1126).
export const meetingListed = (m: ListedMeeting, now: number) => m.status === "scheduled" && (m.end > now || !!m.callRunning);
