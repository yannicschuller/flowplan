// How this person looks at the call (calls package, B1): the view
// (speaker or gallery) and whether picture-in-picture starts by itself –
// kept on this device (modules/calls/layout.ts parseViewPrefs) – and, for the
// running call only, the pinned tile and the full view ("Groß anzeigen":
// the call over the whole workspace; from there the browser's full
// screen). Loaded with the call screen.
import { useSyncExternalStore } from "react";
import { DEFAULT_VIEW_PREFS, parseViewPrefs, type CallLayout, type CallViewPrefs } from "@/modules/calls/layout";

const KEY = "flowplan-call-view";
type State = CallViewPrefs & { pinned: string | null; full: boolean };
let state: State = { ...DEFAULT_VIEW_PREFS, pinned: null, full: false };
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => {
  const snapshot = [...listeners];
  for (const listener of snapshot) listener();
};
function load() {
  if (loaded || !globalThis.window) return;
  loaded = true;
  try {
    state = {
      ...state,
      ...parseViewPrefs(JSON.parse(localStorage.getItem(KEY) || "{}")),
    };
  } catch {}
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ layout: state.layout, autoPip: state.autoPip }));
  } catch {}
}
function change(next: Partial<State>, persist = false) {
  load();
  state = { ...state, ...next };
  if (persist) save();
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => {
  load();
  return state;
};
const serverSnapshot = () => state;
export const useCallViewState = () => useSyncExternalStore(subscribe, snapshot, serverSnapshot);
export const callViewState = snapshot;

export const setCallLayout = (layout: CallLayout) => change({ layout }, true);
export const setAutoPip = (autoPip: boolean) => change({ autoPip }, true);
// Pinned for this person only; the same tile again unpins.
export const togglePin = (key: string) => change({ pinned: state.pinned === key ? null : key });
export const setCallFull = (full: boolean) => {
  if (state.full === full) return;
  change({ full });
  // Leaving the full view leaves the browser's full screen too.
  if (!full && globalThis.document?.fullscreenElement) document.exitFullscreen?.().catch(() => console.warn("Call fullscreen exit unavailable"));
};
// A new call starts unpinned and docked.
export const resetCallView = () => change({ pinned: null, full: false });

// The browser's full screen of the call (from the full view), or of one tile.
export const fullscreenSupported = () => !!globalThis.document?.fullscreenEnabled;
export async function toggleFullscreen(el: Element | null) {
  if (!el || !fullscreenSupported()) return;
  try {
    if (document.fullscreenElement === el) await document.exitFullscreen();
    else await el.requestFullscreen();
  } catch {}
}
