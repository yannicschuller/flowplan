import { useSyncExternalStore } from "react";
import { DEFAULT_EDGE_SWIPE, parseEdgeSwipePref, type EdgeSwipePref } from "./edge-swipe";
import { forwardSwipeSupported } from "./forward-swipe";
import { nativeApp } from "@/modules/ui/native-app";

// "Wischen vom linken Rand" (Settings → Darstellung & Sprache, #285): in the
// app for iPhone, iPad and Android, whether the swipe from the left edge goes back
// (the default) or opens the sidebar. A choice is stored also when it is the
// default, so a later default does not change it. For this device (like the block
// handles); other tabs follow. modules/ui/edge-swipe.ts decides who owns the edge.
const KEY = "flowplan.edge-swipe";
const listeners = new Set<() => void>();
let cached: EdgeSwipePref | null = null;

export function edgeSwipePref(): EdgeSwipePref {
  if (cached !== null) return cached;
  try {
    cached = typeof localStorage !== "undefined" ? parseEdgeSwipePref(localStorage.getItem(KEY)) : DEFAULT_EDGE_SWIPE;
  } catch {
    cached = DEFAULT_EDGE_SWIPE;
  }
  return cached;
}

export function setEdgeSwipePref(value: EdgeSwipePref) {
  cached = parseEdgeSwipePref(value);
  try {
    localStorage.setItem(KEY, cached);
  } catch {}
  listeners.forEach((listener) => listener());
}

export function onEdgeSwipePref(listener: () => void) {
  listeners.add(listener);
  const storage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    cached = null;
    listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", storage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", storage);
  };
}

export function useEdgeSwipePref(): EdgeSwipePref {
  return useSyncExternalStore(onEdgeSwipePref, edgeSwipePref, () => DEFAULT_EDGE_SWIPE);
}

// The choice only does something in the app that takes it
// (FlowplanApp.edgeSwipe): on iPhone and iPad (apps newer than 1.0.12) the
// app's back swipe steps aside, on Android (apps newer than 1.0.13) the app
// keeps a strip of the left edge from the system's back gesture. Elsewhere
// Safari or the system owns its back gesture, or nothing claims the edge.
export function edgeSwipeChoosable(): boolean {
  const app = nativeApp();
  return (app?.platform === "ios" || app?.platform === "android") && typeof app.edgeSwipe === "function";
}

const noop = () => () => {};
export function useEdgeSwipeChoosable(): boolean {
  return useSyncExternalStore(noop, edgeSwipeChoosable, () => false);
}

// Whether the swipe from the right edge goes forward here once "Zurück" is
// chosen (#647, modules/app-shell/forward-swipe.ts).
export function forwardSwipeHere(): boolean {
  const app = nativeApp();
  return forwardSwipeSupported({
    platform: app?.platform === "ios" || app?.platform === "android" ? app.platform : null,
    appTakesChoice: typeof app?.edgeSwipe === "function",
    appForward: typeof app?.forwardState === "function",
  });
}
export function useForwardSwipeHere(): boolean {
  return useSyncExternalStore(noop, forwardSwipeHere, () => false);
}

// Tells the app which way the edge goes (now and on every change).
export function reportEdgeSwipe(pref: EdgeSwipePref = edgeSwipePref()) {
  try {
    // { android: true }: this instance offers the choice on Android too, so
    // the app may keep the edge from the system's back gesture there (an
    // earlier :beta reports without it, and the app ignores it).
    nativeApp()?.edgeSwipe?.(pref, { android: true });
  } catch {}
}
