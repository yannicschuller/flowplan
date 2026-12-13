import { useSyncExternalStore } from "react";
import { darkTheme, useDarkTheme } from "@/modules/ui/dark-theme";
import { DEFAULT_WHITEBOARD_CANVAS, showsDarkCanvas, whiteboardCanvasOf, type WhiteboardCanvasPref } from "@/modules/shared/whiteboard-canvas-pref";

// "Whiteboard-Fläche" (#399, modules/shared/whiteboard-canvas-pref.ts) in the browser:
// set from the bootstrap (modules/app-shell/ui/workspace-app.tsx), by the settings and
// by the board's quick toggle; the boards read it together with the page's
// colour scheme (data-theme on <html>, modules/appearance/theme.ts).
const listeners = new Set<() => void>();
let current: WhiteboardCanvasPref = DEFAULT_WHITEBOARD_CANVAS;
export function whiteboardCanvas(): WhiteboardCanvasPref {
  return current;
}
export function setWhiteboardCanvasLocal(value: Parameters<typeof whiteboardCanvasOf>[0]) {
  const next = whiteboardCanvasOf(value);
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
export function useWhiteboardCanvas(): WhiteboardCanvasPref {
  return useSyncExternalStore(subscribe, whiteboardCanvas, () => DEFAULT_WHITEBOARD_CANVAS);
}

export { darkTheme, useDarkTheme };

// Whether boards show the dark canvas for this person right now.
export function useDarkCanvas(): boolean {
  return showsDarkCanvas(useWhiteboardCanvas(), useDarkTheme());
}
