// The colours of calendars: a device calendar (modules/calendar/device-calendars.ts) has
// its device's colour, or the one its owner chose in K-Note. Entries in
// that colour are a tint of it with a bar beside the normal text colour
// (.calendar-tinted in app/globals.css), never text on the colour itself –
// readable in light and dark whatever the colour. Pure: server and browser.
import { z } from "zod";
import { sourceTone } from "./sidebar-month";

export const CALENDAR_COLOR = /^#[0-9a-f]{6}$/i;

const valid = (value: string | null | undefined) => (value && CALENDAR_COLOR.test(value) ? value.toLowerCase() : null);
// The colour a device calendar shows: the chosen one, else the device's.
export const shownCalendarColor = (link: { custom_color?: string | null; color?: string | null }) => valid(link.custom_color) ?? valid(link.color);

// ---- "Alle Kalender" (#1738, modules/screens/ui/all-calendars.tsx) ----

// A calendar's colour there, as a CSS value: its own, else one of the chart
// colours by its name – the one its entries have in the sidebar's agenda.
export const calendarSwatch = (calendar: { name: string; color?: string | null }) => valid(calendar.color) ?? `var(--chart-${sourceTone(calendar.name)})`;

// The scheduled meetings among the calendars that can be hidden.
export const MEETINGS_CALENDAR = "meetings";
// What the screen remembers on the device; anything broken: the defaults.
export type AllCalendarsPrefs = { mode: "month" | "week"; hidden: string[] };
const CALENDAR_ID = /^[0-9a-f-]{36}$/i;
const storedPrefs = z.object({ mode: z.enum(["month", "week"]).catch("month"), hidden: z.array(z.string().catch("")).catch([]) });
export function parseAllCalendarsPrefs(raw: string | null): AllCalendarsPrefs {
  try {
    const { mode, hidden } = storedPrefs.parse(JSON.parse(raw || "{}"));
    return { mode, hidden: [...new Set(hidden.filter((id) => id === MEETINGS_CALENDAR || CALENDAR_ID.test(id)))].slice(-500) };
  } catch {
    return { mode: "month", hidden: [] };
  }
}
