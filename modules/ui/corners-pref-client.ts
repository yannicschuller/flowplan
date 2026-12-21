import type { z } from "zod";
import { useSyncExternalStore } from "react";
import { cornersAttribute, cornersOf, DEFAULT_CORNERS, type Corners } from "@/modules/shared/corners-pref";

// "Ecken" (#1374, modules/shared/corners-pref.ts) in the browser: the current choice,
// set from the bootstrap (modules/app-shell/ui/workspace-app.tsx) and by the settings,
// which change it at once. Mirrored as data-corners on <html>, so menus and
// dialogs outside the app's root follow; the server renders the same
// attribute on the app's root, so the first paint has it too.
const listeners = new Set<() => void>();
let current: Corners = DEFAULT_CORNERS;
let known = false;
export function cornersPref(): Corners {
  return current;
}
function applyToDocument(value: Corners) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const attribute = cornersAttribute(value);
  if (attribute) root.dataset.corners = attribute;
  else delete root.dataset.corners;
}
export function setCornersLocal(value: z.JSONType | undefined) {
  const next = cornersOf(value);
  const changed = next !== current || !known;
  known = true;
  current = next;
  applyToDocument(next);
  if (changed) listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** The choice; `fallback` (the bootstrap's) until the browser's copy is
 *  set, so the server's render and hydration agree. */
export function useCorners(fallback: Corners = DEFAULT_CORNERS): Corners {
  return useSyncExternalStore(
    subscribe,
    () => (known ? current : fallback),
    () => fallback,
  );
}
