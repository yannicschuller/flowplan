import { useSyncExternalStore } from "react";
import { DEFAULT_POSTPONE_OPTIONS, postponeOptionsOf, type PostponeOption } from "./postpone-options";

// The postpone options of My tasks (#1031, lib/postpone-options.ts) in the
// browser: set from the bootstrap (components/workspace-app.tsx) and by the
// settings (components/settings/user/postpone-settings.tsx), read by
// "Verschieben nach …" (components/move-to-menu.tsx).
const listeners = new Set<() => void>();
let current: readonly PostponeOption[] = DEFAULT_POSTPONE_OPTIONS;
let key = JSON.stringify(current);
export function postponeOptions(): readonly PostponeOption[] {
  return current;
}
export function setPostponeOptionsLocal(value: unknown) {
  const next = postponeOptionsOf(value);
  const nextKey = JSON.stringify(next);
  if (nextKey === key) return;
  current = next;
  key = nextKey;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function usePostponeOptions(): readonly PostponeOption[] {
  return useSyncExternalStore(subscribe, postponeOptions, () => DEFAULT_POSTPONE_OPTIONS);
}
