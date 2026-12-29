// The colours of calendars: a device calendar (lib/device-calendars.ts) has
// its device's colour, or the one its owner chose in Flowplan. Entries in
// that colour are a tint of it with a bar beside the normal text colour
// (.calendar-tinted in app/globals.css), never text on the colour itself –
// readable in light and dark whatever the colour. Pure: server and browser.
import { TASKS_CALENDAR } from "./calendar-tick";
import { sourceTone } from "./sidebar-month";

export const CALENDAR_COLOR = /^#[0-9a-f]{6}$/i;

const valid = (value: unknown) => (typeof value === "string" && CALENDAR_COLOR.test(value) ? value.toLowerCase() : null);
// The colour a device calendar shows: the chosen one, else the device's.
export const shownCalendarColor = (link: { custom_color?: string | null; color?: string | null }) => valid(link.custom_color) ?? valid(link.color);

// ---- "Alle Kalender" (#1738, components/all-calendars.tsx) ----

// A calendar's colour there, as a CSS value: its own, else one of the chart
// colours by its name – the one its entries have in the sidebar's agenda.
export const calendarSwatch = (calendar: { name: string; color?: string | null }) => valid(calendar.color) ?? `var(--chart-${sourceTone(calendar.name)})`;

// The scheduled meetings among the calendars that can be hidden.
export const MEETINGS_CALENDAR = "meetings";
// What the screen remembers on the device; anything broken: the defaults.
export type AllCalendarsPrefs = { mode: "month" | "week" | "overview"; hidden: string[]; weekNumbers?: true };
export function parseAllCalendarsPrefs(raw: string | null): AllCalendarsPrefs {
  try {
    const stored = JSON.parse(raw || "{}") as { mode?: unknown; hidden?: unknown; weekNumbers?: unknown };
    const hidden = Array.isArray(stored.hidden) ? stored.hidden.filter((id): id is string => typeof id === "string" && (id === MEETINGS_CALENDAR || id === TASKS_CALENDAR || /^[0-9a-f-]{36}$/i.test(id))) : [];
    return { mode: stored.mode === "week" || stored.mode === "overview" ? stored.mode : "month", hidden: [...new Set(hidden)].slice(-500), ...(stored.weekNumbers === true ? { weekNumbers: true as const } : {}) };
  } catch {
    return { mode: "month", hidden: [] };
  }
}
