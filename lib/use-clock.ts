import { useSyncExternalStore } from "react";
import { DEFAULT_CLOCK, type ClockPref } from "./clock-pref";
import { clockPref, clockVersion, subscribeClock } from "./clock";

// "Uhrzeit" (#986, lib/clock.ts) for components.
export function useClockPref(): ClockPref {
  return useSyncExternalStore(subscribeClock, clockPref, () => DEFAULT_CLOCK);
}
// The number changes with every change of the clock (the setting, the
// app's device clock): a component that shows times calls it, and renders
// again.
export function useClockVersion(): number {
  return useSyncExternalStore(subscribeClock, clockVersion, () => 0);
}
