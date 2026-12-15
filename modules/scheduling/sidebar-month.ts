// The small month of the sidebar's Calendar tab (#1082,
// modules/scheduling/ui/sidebar-calendar.tsx): the weeks of a month as rows of seven
// days (YYYY-MM-DD, null outside the month), starting on Monday or Sunday
// as the language does (modules/i18n/i18n.ts weekStart).
export type MonthGrid = { year: number; month: number; weeks: (string | null)[][] };

const pad = (n: number) => String(n).padStart(2, "0");

// month: 1 … 12.
export function monthGrid(year: number, month: number, weekStart: "monday" | "sunday" = "monday"): MonthGrid {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // 0 = Sunday … 6 = Saturday; the empty cells before the 1st.
  const lead = weekStart === "sunday" ? first.getUTCDay() : (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) cells.push(`${year}-${pad(month)}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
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
// the meeting's call runs.
type ListedMeeting = { status: string; start: number; end: number; call?: boolean; callRunning?: boolean };
export const meetingLive = (m: ListedMeeting, now: number) => m.status === "scheduled" && (!!(m.callRunning ?? m.call) || (m.start <= now && now < m.end));
// Whether a scheduled meeting is still listed: before its end, or while its
// call runs past it (#1126).
export const meetingListed = (m: ListedMeeting, now: number) => m.status === "scheduled" && (m.end > now || !!m.callRunning);
