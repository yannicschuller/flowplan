import { DEFAULT_CLOCK, clockHours, clockPrefOf, withClock, type ClockHours, type ClockPref } from "./clock-pref";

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
export function clockPref(): ClockPref {
  return pref;
}
// The first bootstrap, before anything renders (no one to tell yet).
let primed = false;
export function primeClockPref(value: unknown) {
  if (primed || value === undefined) return;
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
// changes (back in the foreground) shows with the next render.
export function currentClockHours(): ClockHours {
  return clockHours(pref, pref === "auto" ? deviceHours24() : null);
}
// Intl options for a time of day in the person's clock (see withClock).
export function clockOptions(options: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormatOptions {
  return withClock(options, currentClockHours());
}
// "21:05" / "9:05 PM": a time of day; `extra` adds date parts or a zone.
export function formatTimeOfDay(at: number | Date, tag: string | undefined, extra: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat(tag, clockOptions({ hour: "2-digit", minute: "2-digit", ...extra })).format(at);
}
// A date with time in the person's clock (Intl options as for toLocaleString;
// without any, day and time as toLocaleString shows them).
export function formatDateTime(at: number | Date, tag: string | undefined, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(tag, clockOptions(options ?? { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" })).format(at);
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
if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("flowplan:clock", changed);
