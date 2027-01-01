// The shared date picker's arithmetic (#1137, components/calendar-grid.tsx):
// the weeks of a month, the first weekday, moving the focused day with the
// keyboard, bounds (min/max) and ranges. Days are plain calendar days
// (YYYY-MM-DD) without a time zone: the fields that hold a time keep it
// themselves (lib/date-values.ts), the grid only picks the day. Pure
// functions, tested in tests/date-grid.test.ts.

export type WeekStart = "monday" | "sunday";
export type GridCell = { day: string; outside: boolean };
export type DayRange = { from?: string | null; to?: string | null };

const pad = (n: number) => String(n).padStart(2, "0");
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const format = (d: Date) => `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

// A real calendar day: "2026-02-30" is not one.
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = utc(value);
  return !Number.isNaN(d.getTime()) && format(d) === value;
}
export const monthOf = (day: string) => day.slice(0, 7);
export function daysInMonth(month: string) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}
export function addDays(day: string, days: number) {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + days);
  return format(d);
}
// Where a key moves the focus in an overview with a column per week in which
// only some days can be chosen (`days`, oldest first): Up and Down to the
// entry before and after, Left and Right at least a week (the next entry from
// there on), Home and End to the first and last. It stops at both ends; null
// for any other key.
export function nextEntryDay(key: string, from: string, days: string[]): string | null {
  if (!days.length) return null;
  const first = days[0],
    last = days[days.length - 1];
  const onward = (day: string) => days.find((d) => d >= day) ?? last,
    back = (day: string) => days.findLast((d) => d <= day) ?? first;
  switch (key) {
    case "Home":
      return first;
    case "End":
      return last;
    case "ArrowDown":
      return onward(addDays(from, 1));
    case "ArrowUp":
      return back(addDays(from, -1));
    case "ArrowRight":
      return onward(addDays(from, 7));
    case "ArrowLeft":
      return back(addDays(from, -7));
    default:
      return null;
  }
}
// The same day of another month, or that month's last day (31 Jan + 1 → 28/29 Feb).
export function addMonths(day: string, months: number) {
  const at = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + months;
  const month = `${String(Math.floor(at / 12)).padStart(4, "0")}-${pad((at % 12) + 1)}`;
  return `${month}-${pad(Math.min(Number(day.slice(8, 10)), daysInMonth(month)))}`;
}
// 0 = Sunday … 6 = Saturday.
export const weekdayOf = (day: string) => utc(day).getUTCDay();
// The column of a day in a week that starts on `weekStart` (0 … 6).
export const columnOf = (day: string, weekStart: WeekStart) => (weekStart === "sunday" ? weekdayOf(day) : (weekdayOf(day) + 6) % 7);
export const startOfWeek = (day: string, weekStart: WeekStart) => addDays(day, -columnOf(day, weekStart));
export const endOfWeek = (day: string, weekStart: WeekStart) => addDays(day, 6 - columnOf(day, weekStart));
// The weekdays in column order: 0 = Sunday … 6 = Saturday.
export const weekdayOrder = (weekStart: WeekStart) => (weekStart === "sunday" ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0]);
// The same as ISO weekdays: 1 = Monday … 7 = Sunday.
export const isoWeekdayOrder = (weekStart: WeekStart) => weekdayOrder(weekStart).map((n) => n || 7);

// The weeks a month touches, as rows of seven days – the days of the
// months before and after fill the first and last week (`outside`).
export function monthWeeks(month: string, weekStart: WeekStart): GridCell[][] {
  const first = `${month}-01`;
  const last = `${month}-${pad(daysInMonth(month))}`;
  const weeks: GridCell[][] = [];
  for (let day = startOfWeek(first, weekStart); day <= last; ) {
    const week: GridCell[] = [];
    for (let i = 0; i < 7; i++, day = addDays(day, 1)) week.push({ day, outside: monthOf(day) !== month });
    weeks.push(week);
  }
  return weeks;
}

export const inBounds = (day: string, min?: string | null, max?: string | null) => (!min || day >= min) && (!max || day <= max);
export function clampDay(day: string, min?: string | null, max?: string | null) {
  if (min && day < min) return min;
  if (max && day > max) return max;
  return day;
}

// Where a key moves the focused day in the grid (the WAI-ARIA date picker
// pattern): arrows by a day or a week, Page Up/Down by a month (with Shift
// by a year), Home/End to the start and end of the week. Kept within
// min/max; null for any other key.
export function moveFocus(
  day: string,
  key: string,
  options: { weekStart: WeekStart; shift?: boolean; min?: string | null; max?: string | null },
): string | null {
  const { weekStart, shift, min, max } = options;
  let next: string;
  switch (key) {
    case "ArrowLeft":
      next = addDays(day, -1);
      break;
    case "ArrowRight":
      next = addDays(day, 1);
      break;
    case "ArrowUp":
      next = addDays(day, -7);
      break;
    case "ArrowDown":
      next = addDays(day, 7);
      break;
    case "PageUp":
      next = addMonths(day, shift ? -12 : -1);
      break;
    case "PageDown":
      next = addMonths(day, shift ? 12 : 1);
      break;
    case "Home":
      next = startOfWeek(day, weekStart);
      break;
    case "End":
      next = endOfWeek(day, weekStart);
      break;
    default:
      return null;
  }
  return clampDay(next, min, max);
}

// A range picked with two clicks: the first sets its start, the second its
// end (a day before the start swaps them); a click after a complete range
// starts a new one.
export function pickRange(range: DayRange | null | undefined, day: string): { from: string; to: string | null } {
  const from = range?.from || null,
    to = range?.to || null;
  if (!from || to) return { from: day, to: null };
  return day < from ? { from: day, to: from } : { from, to: day };
}
// Where a day sits in a range, for its look.
export function rangePart(day: string, range: DayRange | null | undefined): "start" | "end" | "single" | "middle" | null {
  const from = range?.from || null,
    to = range?.to || null;
  if (!from) return null;
  if (!to) return day === from ? "single" : null;
  if (day === from && day === to) return "single";
  if (day === from) return "start";
  if (day === to) return "end";
  return day > from && day < to ? "middle" : null;
}

// The date part of a field's value ("2026-10-12", "2026-10-12T09:30") and
// the value with another day, its time kept.
export const dayPart = (value: string | null | undefined) => (value && isDay(value.slice(0, 10)) ? value.slice(0, 10) : "");
export const withDayPart = (value: string | null | undefined, day: string) => (value && value.length > 10 && isDay(value.slice(0, 10)) ? `${day}${value.slice(10)}` : day);
