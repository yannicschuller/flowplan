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
// The button that opened or ended the mode unmounts with it: focus moves to
// "Done" on entry and back to "Customize sidebar" on exit, so Escape and Tab
// keep working from the keyboard.
function focusAfterRender(selector: string, onlyIfLost: boolean) {
  requestAnimationFrame(() => {
    const focused = document.activeElement;
    if (onlyIfLost && focused && focused !== document.body && focused.isConnected) return;
    document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  });
}
export function openSidebarCustomize() {
  set(true);
  focusAfterRender(".sidebar-customize-done button", false);
}
export function closeSidebarCustomize() {
  set(false);
  focusAfterRender(".sidebar-customize-link", true);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function useSidebarCustomizing() {
  return useSyncExternalStore(subscribe, () => customizing, () => false);
}
