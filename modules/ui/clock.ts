import type { z } from "zod";
import { displayTime, displayDateTime } from "@/modules/shared/display-date";
import { DEFAULT_CLOCK, clockHours, clockPrefOf, withClock, type ClockHours, type ClockPref } from "@/modules/shared/clock-pref";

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
export function clockPref(): ClockPref {
  return pref;
}
// The first bootstrap, before anything renders (no one to tell yet).
let primed = false;
export function primeClockPref(value: z.JSONType | undefined) {
  if (primed || value === undefined) return;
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
export function currentClockHours(): ClockHours {
  return clockHours(pref);
}
// Intl options for callers that also need localized components.
export function clockOptions(options: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormatOptions {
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
if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("flowplan:clock", changed);
