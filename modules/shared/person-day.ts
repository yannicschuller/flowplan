// "Today" for the person, not for the server (#1112): the sidebar's "Meine
// Aufgaben" count (modules/tasks/task-badges.ts) counts what is due today or overdue
// on the person's day – the same day My tasks and the start page's task
// widget use, both of which take the browser's date.
//
// The browser's IANA time zone travels in the functional cookie
// `flowplan-zone` (a year, the whole app, first-party only, nothing but the
// zone's name, e.g. "Europe/Copenhagen"): the server renders "/" with it, so
// the first paint already counts the person's day, and every later
// bootstrap (the timed refresh, the live signal) carries it as well. The
// app writes it whenever the device's zone differs from it (first load,
// after travelling). It is kept per device, not with the account: two
// devices in two zones each count their own day. Nothing else is stored.
// Without the cookie (API tokens, the first request after the update) the
// server's day counts, as before.
//
// Runs in the browser and on the server.

export const ZONE_COOKIE = "flowplan-zone";

// An IANA name (or "UTC") the runtime knows; null for anything else.
export function parseZone(value: string | null | undefined): string | null {
  if (!value) return null;
  let zone = value;
  try {
    zone = decodeURIComponent(value);
  } catch {
    return null;
  }
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(zone)) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

// The zone from a Cookie header ("a=1; flowplan-zone=Europe%2FBerlin").
export function zoneFromCookies(header: string | null | undefined): string | null {
  const own = (header || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${ZONE_COOKIE}=`));
  return parseZone(own?.slice(ZONE_COOKIE.length + 1));
}

/** For document.cookie: a year, the whole app, first-party only. */
export function zoneCookie(zone: string): string {
  return `${ZONE_COOKIE}=${encodeURIComponent(zone)}; path=/; max-age=31536000; samesite=lax`;
}

// The server's own day (the morning reminders of modules/tasks/doc-tasks.ts use it).
export function serverToday(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// The date (YYYY-MM-DD) in `zone` at `now`; without a known zone the
// server's day.
export function dayIn(zone: string | null | undefined, now: Date | number = new Date()): string {
  const at = typeof now === "number" ? new Date(now) : now;
  const valid = parseZone(zone);
  if (!valid) return serverToday(at);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: valid, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

// The device's zone in the browser (modules/shared/date-values.ts browserZone, without
// its Temporal import).
export function deviceZone(): string | null {
  try {
    return parseZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return null;
  }
}
