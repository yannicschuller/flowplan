import { useSyncExternalStore } from "react";
import { DEFAULT_POSTPONE_OPTIONS, postponeOptionsOf, type PostponeOption } from "@/modules/shared/postpone-options";

// The postpone options of My tasks (#1031, modules/shared/postpone-options.ts) in the
// browser: set from the bootstrap (modules/app-shell/ui/workspace-app.tsx) and by the
// settings (modules/settings/ui/user/postpone-settings.tsx), read by
// "Verschieben nach …" (modules/tasks/ui/move-to-menu.tsx).
const listeners = new Set<() => void>();
let current: readonly PostponeOption[] = DEFAULT_POSTPONE_OPTIONS;
let key = JSON.stringify(current);
export function postponeOptions(): readonly PostponeOption[] {
  return current;
}
export function setPostponeOptionsLocal(value: Parameters<typeof postponeOptionsOf>[0]) {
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
