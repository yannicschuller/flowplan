import { useSyncExternalStore } from "react";
import { DEFAULT_SIDEBAR_TABS, sidebarTabsOf } from "./sidebar-tabs-pref";
import { DEFAULT_SIDEBAR_TAB_LAYOUT, sameSidebarTabLayout, sidebarTabLayoutOf, type SidebarTabLayout } from "./sidebar-tabs";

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

// Which tabs show and their order (lib/sidebar-tabs.ts SidebarTabLayout):
// set from the bootstrap and by the tab row's menu (saved with
// profile.sidebarTabLayout).
const layoutListeners = new Set<() => void>();
let layout: SidebarTabLayout = DEFAULT_SIDEBAR_TAB_LAYOUT;
export function sidebarTabLayoutPref(): SidebarTabLayout {
  return layout;
}
export function setSidebarTabLayoutLocal(value: unknown) {
  const next = sidebarTabLayoutOf(value ?? null);
  if (sameSidebarTabLayout(next, layout)) return;
  layout = next;
  layoutListeners.forEach((listener) => listener());
}
function subscribeLayout(listener: () => void) {
  layoutListeners.add(listener);
  return () => {
    layoutListeners.delete(listener);
  };
}
export function useSidebarTabLayout(): SidebarTabLayout {
  return useSyncExternalStore(subscribeLayout, sidebarTabLayoutPref, () => DEFAULT_SIDEBAR_TAB_LAYOUT);
}
