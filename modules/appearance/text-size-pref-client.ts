import type { z } from "zod";
import { useSyncExternalStore } from "react";
import { DEFAULT_TEXT_SIZE, textSizeOf, type TextSize } from "@/modules/shared/text-size-pref";

// "Textgröße" (#857, modules/shared/text-size-pref.ts) in the browser: the current
// choice, set from the bootstrap (modules/app-shell/ui/workspace-app.tsx) and by the
// settings, which change it at once; modules/appearance/ui/text-size-style.tsx turns
// it into the style element.
const listeners = new Set<() => void>();
let current: TextSize = DEFAULT_TEXT_SIZE;
let known = false;
export function textSizePref(): TextSize {
  return current;
}
export function setTextSizeLocal(value: z.JSONType | undefined) {
  const next = textSizeOf(value);
  const changed = next !== current || !known;
  known = true;
  current = next;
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
export function useTextSize(fallback: TextSize = DEFAULT_TEXT_SIZE): TextSize {
  return useSyncExternalStore(
    subscribe,
    () => (known ? current : fallback),
    () => fallback,
  );
}
