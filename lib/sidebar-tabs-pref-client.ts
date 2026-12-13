import { useSyncExternalStore } from "react";
import { DEFAULT_SIDEBAR_TABS, sidebarTabsOf } from "./sidebar-tabs-pref";

// "Seitenleiste mit Tabs" (#1082, lib/sidebar-tabs-pref.ts) in the browser:
// set from the bootstrap (components/workspace-app.tsx) and by the settings.
const listeners = new Set<() => void>();
let current = DEFAULT_SIDEBAR_TABS;
export function sidebarTabsPref(): boolean {
  return current;
}
export function setSidebarTabsLocal(value: unknown) {
  const next = sidebarTabsOf(value);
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
export function useSidebarTabsPref(): boolean {
  return useSyncExternalStore(subscribe, sidebarTabsPref, () => DEFAULT_SIDEBAR_TABS);
}
