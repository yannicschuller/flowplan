// The colours of calendars: a device calendar (lib/device-calendars.ts) has
// its device's colour, or the one its owner chose in Flowplan. Entries in
// that colour are a tint of it with a bar beside the normal text colour
// (.calendar-tinted in app/globals.css), never text on the colour itself –
// readable in light and dark whatever the colour. Pure: server and browser.
export const CALENDAR_COLOR = /^#[0-9a-f]{6}$/i;

const valid = (value: unknown) => (typeof value === "string" && CALENDAR_COLOR.test(value) ? value.toLowerCase() : null);
// The colour a device calendar shows: the chosen one, else the device's.
export const shownCalendarColor = (link: { custom_color?: string | null; color?: string | null }) => valid(link.custom_color) ?? valid(link.color);
