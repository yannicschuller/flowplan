import { DEFAULT_CLOCK, clockHours, clockPrefOf, languageHours, regionalHours24, withClock, type ClockHours, type ClockPref } from "./clock-pref";
import { LOCALE_TAG } from "./locale-tag";

// "Uhrzeit" (#986, lib/clock-pref.ts) in the browser: the person's choice
// (from the bootstrap and the settings), the device's clock where an app
// reports it, and the Intl options and texts for times of day. Without
// React (the date chips of lib/date-chip-show.ts reach the server's
// document schema); the hooks are in lib/use-clock.ts.

let pref: ClockPref = DEFAULT_CLOCK;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  listeners.forEach((listener) => listener());
};

// The device's 24-hour setting as an app reports it (null: no app, or an
// app that does not say).
export function deviceHours24(host: unknown = typeof window === "undefined" ? undefined : window): boolean | null {
  const w = host as { FlowplanApp?: { hours24?: unknown }; FlowplanDesktop?: { hours24?: unknown } } | undefined;
  const value = w?.FlowplanApp?.hours24 ?? w?.FlowplanDesktop?.hours24;
  return typeof value === "boolean" ? value : null;
}
// The browser's regional format for the language of `tag` (lib/clock-pref.ts
// regionalHours24; null: no browser, or none for that language).
export function browserHours24(tag: string | undefined, host: unknown = typeof window === "undefined" ? undefined : window): boolean | null {
  const nav = (host as { navigator?: { languages?: unknown; language?: unknown } } | undefined)?.navigator;
  if (!nav || !tag) return null;
  const tags = [...(Array.isArray(nav.languages) ? nav.languages : []), nav.language];
  return regionalHours24(tag, tags);
}
// The page's language tag in the browser (undefined on the server, where
// the page's language is not known).
const pageTag = () => (typeof document === "undefined" ? undefined : LOCALE_TAG);
export function clockPref(): ClockPref {
  return pref;
}
// The first bootstrap, before anything renders (no one to tell yet). Only
// in the browser: on the server the module is shared by every request, and
// one person's choice must not stay for the next.
let primed = false;
export function primeClockPref(value: unknown) {
  if (primed || value === undefined || typeof window === "undefined") return;
  primed = true;
  pref = clockPrefOf(value);
}
// Later bootstraps and the settings.
export function setClockPrefLocal(value: unknown) {
  primed = true;
  const next = clockPrefOf(value);
  if (next === pref) return;
  pref = next;
  changed();
}
// The clock of this page now: asked on every use, so a value the app
// changes (back in the foreground) shows with the next render. Automatic:
// the device's (an app), else the browser's regional format for the
// language of `tag` (the page's), else null – the language's.
export function currentClockHours(tag: string | undefined = pageTag()): ClockHours {
  if (pref !== "auto") return clockHours(pref);
  const device = deviceHours24();
  return clockHours(pref, device, device === null ? browserHours24(tag) : null);
}
// Intl options for a time of day in the person's clock (see withClock), for
// text in `tag` (the page's language unless given). Where the clock is the
// language's, it is named all the same, so 12 hours never read "01:05 PM".
export function clockOptions(options: Intl.DateTimeFormatOptions = {}, tag: string | undefined = pageTag()): Intl.DateTimeFormatOptions {
  return withClock(options, currentClockHours(tag) ?? languageHours(tag));
}
// "21:05" / "1:05 PM": a time of day; `extra` adds date parts or a zone.
export function formatTimeOfDay(at: number | Date, tag: string | undefined, extra: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat(tag, clockOptions({ hour: "2-digit", minute: "2-digit", ...extra }, tag ?? pageTag())).format(at);
}
// A stored time of day ("09:00", "23:55" – 24 hours, as settings and
// pickers keep it) in the person's clock: "09:00" or "9:00 AM" (#1276).
// Anything else stays as it is.
export function formatClockTime(hhmm: string, tag: string | undefined = pageTag()): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return hhmm;
  return formatTimeOfDay(Date.UTC(2026, 0, 1, Number(m[1]), Number(m[2])), tag, { timeZone: "UTC" });
}
// A date with time in the person's clock (Intl options as for toLocaleString;
// without any, day and time as toLocaleString shows them).
export function formatDateTime(at: number | Date, tag: string | undefined, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(tag, clockOptions(options ?? { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }, tag ?? pageTag())).format(at);
}

// The clock this device reports to the server (#1276, PUT
// /api/me/device-clock): the app's, else the browser's regional format for
// the page's language, else the hour cycle of the browser's own language
// (null: none known). Texts the server writes without a request (push,
// e-mail, messengers) follow it on "automatic".
export function reportableHours24(host: unknown = typeof window === "undefined" ? undefined : window): boolean | null {
  const device = deviceHours24(host);
  if (device !== null) return device;
  const regional = browserHours24(pageTag(), host);
  if (regional !== null) return regional;
  const nav = (host as { navigator?: { language?: unknown } } | undefined)?.navigator;
  const own = languageHours(typeof nav?.language === "string" ? nav.language : undefined);
  return own === null ? null : own === 24;
}
// Once per page load (and per browser session, where sessionStorage
// works): the reported clock when it differs from what the server knows.
const REPORTED = "flowplan.deviceClock";
let reported = false;
export function reportDeviceClock(known: boolean | null | undefined, send: (hours24: boolean) => Promise<unknown>) {
  if (reported || typeof window === "undefined") return;
  const hours24 = reportableHours24();
  if (hours24 === null || hours24 === known) return;
  reported = true;
  try {
    if (window.sessionStorage.getItem(REPORTED) === String(hours24)) return;
    window.sessionStorage.setItem(REPORTED, String(hours24));
  } catch {}
  void send(hours24).catch(() => {});
}

// The same for the device's time zone (#1994): the reminder of an all-day
// meeting comes in the morning or evening where the person is. Again once the
// zone changes while the page is open (a trip) and it is asked anew.
const REPORTED_ZONE = "flowplan.deviceZone";
let reportedZone: string | null = null;
export function reportDeviceZone(known: string | null | undefined, send: (timeZone: string) => Promise<unknown>) {
  if (typeof window === "undefined") return;
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!zone || zone === known || zone === reportedZone) return;
  reportedZone = zone;
  try {
    if (window.sessionStorage.getItem(REPORTED_ZONE) === zone) return;
    window.sessionStorage.setItem(REPORTED_ZONE, zone);
  } catch {}
  void send(zone).catch(() => {});
}

// Components that show times re-render when the setting or the device's
// clock changes (the app's event "flowplan:clock"): lib/use-clock.ts.
export function subscribeClock(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const clockVersion = () => version;
// The browser's languages changed (its settings): the regional format may
// have, too.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("flowplan:clock", changed);
  window.addEventListener("languagechange", changed);
}

