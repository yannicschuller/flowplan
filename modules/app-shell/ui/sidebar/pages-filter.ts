"use client";
// The pages filter above the tree stays folded until "Filter pages" in a
// space's "…" menu opens it (the phone's drawer keeps its own field); it
// folds again when left empty. One per tab of the browser, like the sidebar.
import { useSyncExternalStore } from "react";

let open = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (open === next) return;
  open = next;
  for (const listener of listeners) listener();
}
export const openPagesFilter = () => set(true);
export const closePagesFilter = () => set(false);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function useShowPagesFilter() {
  return useSyncExternalStore(subscribe, () => open, () => false);
}
