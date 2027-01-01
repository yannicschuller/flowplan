import { useSyncExternalStore } from "react";
import { DEFAULT_WEEK_NUMBERS, weekNumbersOf } from "./week-numbers-pref";

// "Kalenderwochen" (#1904, lib/week-numbers-pref.ts) in the browser: the
// current choice, set from the bootstrap (components/workspace-app.tsx) and
// by the settings. Without either (a booking page for guests) they are off.
const listeners = new Set<() => void>();
let current = DEFAULT_WEEK_NUMBERS;
export function weekNumbers(): boolean {
  return current;
}
export function setWeekNumbersLocal(value: unknown) {
  const next = weekNumbersOf(value);
  if (next === current) return;
  current = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useWeekNumbers(): boolean {
  return useSyncExternalStore(subscribe, weekNumbers, () => DEFAULT_WEEK_NUMBERS);
}
