"use client";
// "Customize sidebar": the sidebar's edit mode. Outside it the sidebar shows
// its sections with no editing tools; in it every shortcut and section is a
// compact row with its handle, settings and ×, "+ Add shortcut" and
// "+ Add section" end the lists, and "Done" leaves it. One per tab of the
// browser (the sidebar is one).
import { useSyncExternalStore } from "react";

let customizing = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (customizing === next) return;
  customizing = next;
  for (const listener of listeners) listener();
}
export const openSidebarCustomize = () => set(true);
export const closeSidebarCustomize = () => set(false);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function useSidebarCustomizing() {
  return useSyncExternalStore(subscribe, () => customizing, () => false);
}
