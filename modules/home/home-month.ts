// The "Month" display of the start page's Agenda widget (#1495,
// modules/home/ui/widgets.tsx, modules/home/home-widgets.ts): the days of a month,
// paging by a month, the number of entries per day (the grid's marks) and
// how much of a month the answer carries. Pure functions without
// dependencies beyond zod and modules/shared/date-grid.ts: they run on the server and in the
// browser, tested in tests/home-month.test.ts. The grid itself is the
// sidebar calendar's (modules/shared/sidebar-month.ts monthGrid).
import { z } from "zod";
import { daysInMonth, isDay } from "@/modules/shared/date-grid";

const pad = (n: number) => String(n).padStart(2, "0");

export const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const isMonth = (value: string | number | null | undefined) => monthKey.safeParse(value).success;
type DayItem = { day?: string | null };
type DayCounts = Record<string, number>;
// "2026-10" of "2026-10-15".
export const monthOfDay = (day: string) => day.slice(0, 7);
// Every day of a month in order (YYYY-MM-DD).
export function monthDays(month: string): string[] {
  return Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${pad(i + 1)}`);
}
// The month before or after (step -1 / 1, or more), across years.
export function stepMonth(month: string, step: number): string {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + step;
  return `${String(Math.floor(at / 12)).padStart(4, "0")}-${pad((at % 12) + 1)}`;
}
// Entries per day: the marks of the grid.
export function dayCounts(items: DayItem[]) {
  const counts: DayCounts = {};
  for (const i of items) if (i.day && isDay(i.day)) counts[i.day] = (counts[i.day] ?? 0) + 1;
  return counts;
}
// The day a month shows below its grid: the one picked, while it lies in
// the month; else today, when it does; else none (the month's own hint).
export function shownDay(month: string, picked: string | null, today: string): string | null {
  if (picked && monthOfDay(picked) === month) return picked;
  return monthOfDay(today) === month ? today : null;
}
// The month's entries as the answer carries them: in order, while they fit
// in `bytes` and `max`; the counts always cover all of them. A day whose
// entries did not all fit is asked for on its own when picked.
export function fitMonth<T extends DayItem>(items: T[], bytes: number, max: number) {
  const kept: T[] = [];
  let size = 0;
  for (const item of items) {
    const next = JSON.stringify(item).length + 1;
    if (kept.length >= max || size + next > bytes) break;
    kept.push(item);
    size += next;
  }
  return { items: kept, counts: dayCounts(items), total: items.length };
}
// Whether the answer holds all entries of a day.
export function dayComplete(day: string, items: DayItem[], counts: DayCounts) {
  return items.filter((i) => i.day === day).length >= (counts[day] ?? 0);
}
