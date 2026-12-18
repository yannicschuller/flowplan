import { z } from "zod";
import { displayTime, displayDateTime } from "@/modules/shared/display-date";
import { DEFAULT_CLOCK, clockHours, clockPrefOf, languageHours, regionalHours24, withClock, type ClockHours, type ClockPref } from "@/modules/shared/clock-pref";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";

// Preserve bootstrap and app bridge state for old clients. The UI uses
// the same 24-hour clock for every device and language.
let pref: ClockPref = DEFAULT_CLOCK;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  listeners.forEach((listener) => listener());
};

// The device's 24-hour setting as an app reports it (null: no app, or an
// app that does not say).
type ClockHost = Window & { FlowplanApp?: { hours24?: z.JSONType }; FlowplanDesktop?: { hours24?: z.JSONType } };
export function deviceHours24(host: ClockHost | undefined = typeof window === "undefined" ? undefined : window): boolean | null {
  const value = host?.FlowplanApp?.hours24 ?? host?.FlowplanDesktop?.hours24;
  return z.boolean().safeParse(value).data ?? null;
}
// The browser's regional format for the language of `tag` (modules/shared/clock-pref.ts
// regionalHours24; null: no browser, or none for that language).
type LanguageHost = { navigator?: { languages?: readonly z.JSONType[] | z.JSONType; language?: z.JSONType } };
export function browserHours24(tag: string | undefined, host: LanguageHost | undefined = typeof window === "undefined" ? undefined : window): boolean | null {
  const nav = host?.navigator;
  if (!nav || !tag) return null;
  const tags = [...(Array.isArray(nav.languages) ? nav.languages : []), nav.language];
  return regionalHours24(tag, tags);
}
export function clockPref(): ClockPref {
  return pref;
}
// The first bootstrap, before anything renders (no one to tell yet). Only
// in the browser: on the server the module is shared by every request, and
// one person's choice must not stay for the next.
let primed = false;
export function primeClockPref(value: z.JSONType | undefined) {
  if (primed || value === undefined || typeof window === "undefined") return;
  primed = true;
  pref = clockPrefOf(value);
}
// Later bootstraps and the settings.
export function setClockPrefLocal(value: z.JSONType | undefined) {
  primed = true;
  const next = clockPrefOf(value);
  if (next === pref) return;
  pref = next;
  changed();
}
export function currentClockHours(_tag?: string): ClockHours {
  return clockHours(pref);
}
// Intl options for callers that also need localized components.
export function clockOptions(options: Intl.DateTimeFormatOptions = {}, _tag?: string): Intl.DateTimeFormatOptions {
  return withClock(options, currentClockHours());
}
// Keep the legacy signatures for callers. Absolute dates are always ISO.
export function formatTimeOfDay(at: number | Date, _tag: string | undefined, extra: Intl.DateTimeFormatOptions = {}): string {
  const format = extra.day || extra.dateStyle || extra.year || extra.month ? displayDateTime : displayTime;
  return format(at, extra.timeZone, !!extra.second);
}
// A stored time of day ("09:00", "23:55" – 24 hours, as settings and
// pickers keep it) in the person's clock (#1276); this UI shows it as
// "09:00". Anything else stays as it is.
export function formatClockTime(hhmm: string, tag?: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return hhmm;
  return formatTimeOfDay(Date.UTC(2026, 0, 1, Number(m[1]), Number(m[2])), tag, { timeZone: "UTC" });
}
export function formatDateTime(at: number | Date, _tag: string | undefined, options?: Intl.DateTimeFormatOptions): string {
  return displayDateTime(at, options?.timeZone, !!options?.second);
}

// The clock this device reports to the server (#1276, PUT
// /api/me/device-clock): the app's, else the browser's regional format for
// the page's language, else the hour cycle of the browser's own language
// (null: none known). Texts the server writes without a request (push,
// e-mail, messengers) follow it on "automatic".
type ReportHost = LanguageHost & { FlowplanApp?: object; FlowplanDesktop?: object };
const deviceClock = z.object({ hours24: z.boolean() });
export function reportableHours24(host: ReportHost | undefined = typeof window === "undefined" ? undefined : window): boolean | null {
  const device = deviceClock.safeParse(host?.FlowplanApp).data?.hours24 ?? deviceClock.safeParse(host?.FlowplanDesktop).data?.hours24 ?? null;
  if (device !== null) return device;
  const regional = browserHours24(LOCALE_TAG, host);
  if (regional !== null) return regional;
  const own = languageHours(z.string().safeParse(host?.navigator?.language).data);
  return own === null ? null : own === 24;
}
// Once per page load (and per browser session, where sessionStorage
// works): the reported clock when it differs from what the server knows.
const REPORTED = "flowplan.deviceClock";
let reported = false;
export function reportDeviceClock(known: boolean | null | undefined, send: (hours24: boolean) => Promise<Response>) {
  if (reported || typeof window === "undefined") return;
  const hours24 = reportableHours24();
  if (hours24 === null || hours24 === known) return;
  reported = true;
  try {
    if (window.sessionStorage.getItem(REPORTED) === String(hours24)) return;
    window.sessionStorage.setItem(REPORTED, String(hours24));
  } catch {}
  send(hours24).catch((error) => console.warn("Reporting the device clock failed", error));
}

// Components that show times re-render when the setting or the device's
// clock changes (the app's event "flowplan:clock"): modules/ui/use-clock.ts.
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

