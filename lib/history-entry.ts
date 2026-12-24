// The current entry of the tab's history and the steps a page adds itself.
// Apart from lib/history-nav.ts, which knows the settings and the pages: the
// file viewers use this on every page, the sign-in included.
import { layerBase } from "./layer-entry";

export type NavigationEntry = { key: string; url: string | null; index: number };
export type NavigationLike = EventTarget & {
  currentEntry: NavigationEntry | null;
  entries: () => NavigationEntry[];
  traverseTo: (key: string) => { committed: Promise<unknown>; finished: Promise<unknown> };
};
export const navigationApi = (): NavigationLike | null => {
  if (typeof window === "undefined") return null;
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  return nav && typeof nav.entries === "function" && typeof nav.traverseTo === "function" ? nav : null;
};

// The current entry of the tab's history, the same on every return to it by
// back and forward and new for every new step (the Navigation API's key;
// null without it). components/workspace-app.tsx keeps the pane's scroll
// position per entry with it (#262).
export function currentEntryKey(): string | null {
  const nav = navigationApi();
  // A sheet's step (lib/layer-entry.ts) belongs to the page under it.
  return nav ? (layerBase(history.state) ?? nav.currentEntry?.key ?? null) : null;
}

// The page added a step of its own (history.pushState reports nothing):
// lib/history-nav.ts follows it.
let follower: (() => void) | null = null;
export function noteHistoryEntry() {
  follower?.();
}
export function followHistoryEntries(listener: () => void): () => void {
  follower = listener;
  return () => {
    if (follower === listener) follower = null;
  };
}
