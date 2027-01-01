import { z } from "zod";

// "Kalenderwochen" (#1904, Settings → Appearance & language): the week
// numbers (lib/calendar-week.ts) in the small calendars: the sidebar's
// Calendar tab, the start page's month and every date picker. Off by
// default. Stored per person on the server (users.week_numbers: NULL = never
// chosen, off; 0 = off; 1 = on), so the choice holds on every device.
// Calendar views and "All calendars" keep their own switch per view.
export const DEFAULT_WEEK_NUMBERS = false;
export const weekNumbersSchema = z.boolean();

// What a stored value means: only an explicit "on" turns them on.
export function weekNumbersOf(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}
