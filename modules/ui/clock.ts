import type { z } from "zod";
import { displayTime, displayDateTime } from "@/modules/shared/display-date";
import { DEFAULT_CLOCK, clockHours, clockPrefOf, regionalHours24, withClock, type ClockHours, type ClockPref } from "@/modules/shared/clock-pref";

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
  return typeof value === "boolean" ? value : null;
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
export function formatDateTime(at: number | Date, _tag: string | undefined, options?: Intl.DateTimeFormatOptions): string {
  return displayDateTime(at, options?.timeZone, !!options?.second);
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
