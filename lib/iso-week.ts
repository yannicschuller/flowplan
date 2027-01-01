// Days counted from 1970-01-01 (UTC) and the ISO calendar week. On their own,
// apart from the timeline's scale (lib/timeline-scale.ts): the small calendars
// of every page need the week's number (lib/calendar-week.ts), not the scale.
export const DAY = 86400000;

export function epoch(year: number, month: number, date: number) {
  const d = new Date(0);
  d.setUTCFullYear(year, month, date);
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime() / DAY;
}
export const parts = (day: number) => {
  const d = new Date(day * DAY);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), date: d.getUTCDate(), weekday: (d.getUTCDay() + 6) % 7 };
};

// ISO 8601 calendar week (weeks start on Monday, week 1 holds the first
// Thursday of the year).
export function isoWeek(day: number) {
  const thursday = day - parts(day).weekday + 3,
    year = parts(thursday).year;
  return { year, week: Math.floor((thursday - epoch(year, 0, 1)) / 7) + 1 };
}
