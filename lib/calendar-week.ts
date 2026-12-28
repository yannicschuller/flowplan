// The number of a calendar week (#1904), by the day its weeks start on:
//
//   Monday    ISO 8601 – week 1 holds the year's first Thursday (4 January);
//   Sunday    as in the US – week 1 is the week with 1 January;
//   any other day, such as Saturday: week 1 is the week with 1 January too,
//             as the regions that start their weeks on Saturday count.
//
// Except by ISO, the last days of December can therefore already be in
// week 1. Pure (tests/calendar-week.test.ts).
import { addDays, weekdayOf } from "./date-grid";
import { DAY, isoWeek } from "./timeline-scale";

const FIRST = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 } as const;
export type WeekFirstDay = keyof typeof FIRST;

const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY);
const startOfWeek = (day: string, first: WeekFirstDay) => addDays(day, -((weekdayOf(day) - FIRST[first] + 7) % 7));

// The week `day` (YYYY-MM-DD) is in, and the year that week is counted to.
export function weekNumber(day: string, first: WeekFirstDay = "monday"): { year: number; week: number } {
  if (first === "monday") return isoWeek(dayNumber(day));
  const start = startOfWeek(day, first);
  const year = Number(addDays(start, 6).slice(0, 4));
  const one = startOfWeek(`${String(year).padStart(4, "0")}-01-01`, first);
  return { year, week: (dayNumber(start) - dayNumber(one)) / 7 + 1 };
}
