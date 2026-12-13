import { useSyncExternalStore } from "react";
import { DEFAULT_PAGE_OPEN, pageOpenOf, type PageOpenPref } from "./page-open-pref";

// "Seiten öffnen" (#859, modules/database-model/page-open-pref.ts) in the browser: set from the
// bootstrap (modules/app-shell/ui/workspace-app.tsx) and by the settings; overviews,
// database views and the search read it when a page or record is clicked.
const listeners = new Set<() => void>();
let current: PageOpenPref = DEFAULT_PAGE_OPEN;
export function pageOpen(): PageOpenPref {
  return current;
}
export function setPageOpenLocal(value: Parameters<typeof pageOpenOf>[0]) {
  const next = pageOpenOf(value);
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
export function usePageOpen(): PageOpenPref {
  return useSyncExternalStore(subscribe, pageOpen, () => DEFAULT_PAGE_OPEN);
}
