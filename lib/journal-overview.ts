// The journal's own page (#2015): which parts of the overview it shows, the
// heatmap that grows with the journal, and the list of days by year and
// month. Pure functions, used by the browser (components/journal-view.tsx)
// and the server (the settings' schema), tested in
// tests/journal-overview.test.ts.
import { shiftDate } from "./journal-nav";

// ---- Settings (stored with the journal's options) ----

// The parts above the days, each a switch, all on by default.
export const OVERVIEW_PARTS = ["showStreak", "showCounts", "showHeatmap", "showMemories", "showTrends"] as const;
export type OverviewPart = (typeof OVERVIEW_PARTS)[number];
// What a day shows in the list by itself, each a switch, all on by default.
export const LIST_PARTS = ["listExcerpt", "listPlace", "listMood", "listPhoto"] as const;
export type ListPart = (typeof LIST_PARTS)[number];
// `listTrackers` and `listProperties` (ids) come on top; `dayOverview` puts
// the heatmap above each day, folded.
export type OverviewOptions = Partial<Record<OverviewPart | ListPart, boolean>> & {
  listTrackers?: string[];
  listProperties?: string[];
  dayOverview?: boolean;
};
export const MAX_LIST_PROPERTIES = 20;
// Data from before the setting (an offline copy) shows every part.
export const shows = (options: OverviewOptions | undefined, part: OverviewPart | ListPart) => options?.[part] !== false;

// ---- Heatmap ----

const WEEKS = 53;
// A new journal: this many weeks, so a few squares do not look broken.
export const MIN_WEEKS = 12;
// `recent`: up to today; else a calendar year (YYYY).
export type HeatmapPeriod = { key: string; from: string; to: string; start: string; end: string };
export type HeatmapCell = { date: string; state: "in" | "outside" | "future" };
const monday = (day: string) => shiftDate(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

// The periods one can look at, the newest first: the last year, from the
// first entry on; when the journal is older, each calendar year before.
export function heatmapPeriods(dates: readonly string[], today: string): HeatmapPeriod[] {
  let first = today;
  for (const date of dates) if (date < first) first = date;
  const since = shiftDate(monday(today), -(WEEKS - 1) * 7);
  const from = first > since ? first : since;
  const start = monday(from);
  const least = shiftDate(start, MIN_WEEKS * 7 - 1);
  const week = shiftDate(monday(today), 6);
  const periods: HeatmapPeriod[] = [{ key: "recent", from, to: today, start, end: week > least ? week : least }];
  if (first < since)
    for (let year = Number(since.slice(0, 4)); year >= Number(first.slice(0, 4)); year--) {
      const begin = `${year}-01-01`,
        to = `${year}-12-31`;
      const from = first > begin ? first : begin;
      periods.push({ key: String(year), from, to, start: monday(from), end: shiftDate(monday(to), 6) });
    }
  return periods;
}
// The period that shows a day (0 when none does).
export const periodOf = (periods: readonly HeatmapPeriod[], day: string | undefined) => (day ? Math.max(0, periods.findIndex((p) => day >= p.from && day <= p.to)) : 0);
// Whole weeks, Monday first.
export function heatmapCells(period: HeatmapPeriod): HeatmapCell[] {
  const cells: HeatmapCell[] = [];
  for (let date = period.start; date <= period.end; date = shiftDate(date, 1))
    cells.push({ date, state: date < period.from ? "outside" : date <= period.to ? "in" : period.key === "recent" ? "future" : "outside" });
  return cells;
}

// ---- List ----

export type DayOrder = "newest" | "oldest";
export type MonthDays<D> = { key: string; days: D[] };
export type YearDays<D> = { key: string; count: number; months: MonthDays<D>[] };
// The days by year (YYYY) and month (YYYY-MM), in the order asked for.
export function groupDays<D extends { journal_date: string }>(days: readonly D[], order: DayOrder): YearDays<D>[] {
  const by = order === "newest" ? -1 : 1;
  const sorted = [...days].sort((a, b) => (a.journal_date < b.journal_date ? -by : a.journal_date > b.journal_date ? by : 0));
  const years: YearDays<D>[] = [];
  for (const day of sorted) {
    const month = day.journal_date.slice(0, 7);
    let year = years.at(-1);
    if (year?.key !== month.slice(0, 4)) years.push((year = { key: month.slice(0, 4), count: 0, months: [] }));
    let group = year.months.at(-1);
    if (group?.key !== month) year.months.push((group = { key: month, days: [] }));
    group.days.push(day);
    year.count++;
  }
  return years;
}
// What is unfolded at first: the months on top until about two months of
// days are shown. The rest is rendered when somebody opens it, so a
// journal of many years stays fast.
export const OPEN_DAYS = 45;
export function firstOpen<D>(years: readonly YearDays<D>[], least = OPEN_DAYS): Set<string> {
  const open = new Set<string>();
  let shown = 0;
  for (const year of years)
    for (const month of year.months) {
      if (shown >= least) return open;
      open.add(year.key).add(month.key);
      shown += month.days.length;
    }
  return open;
}
