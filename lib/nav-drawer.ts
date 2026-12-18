"use client";
// The navigation drawer (phones, and the collapsed sidebar over the page on
// wider windows) as it is shown right now (#1314). A tap on "Navigation"
// changes this at once: the app's shell slides the drawer by it
// (data-nav, app/globals.css) and the bottom bar's tab follows, while the
// rest of the app – a large tree with the open document – renders the new
// state afterwards, in a transition, without holding up the slide.
import { useSyncExternalStore } from "react";

let shown = false;
const listeners = new Set<() => void>();

export function navDrawerShown() {
  return shown;
}

// Shows or hides the drawer; returns whether that changed anything.
export function showNavDrawer(open: boolean) {
  if (open === shown) return false;
  shown = open;
  for (const listener of [...listeners]) listener();
  return true;
}

export function subscribeNavDrawer(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const serverShown = () => false;

// For the few parts that move with the drawer (the bottom bar's tab).
export function useNavDrawerShown() {
  return useSyncExternalStore(subscribeNavDrawer, navDrawerShown, serverShown);
}
