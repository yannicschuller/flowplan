import type { PaletteHandle, PaletteOpenOptions } from "./command-palette";
import { useCallback, useRef, useState } from "react";
export function usePaletteHandle() {
  "use no memo";
  // The quick search and command palette (modules/app-shell/ui/command-palette.tsx):
  // its state is its own, so opening it and typing in it never re-render
  // the workspace (#610). Opened and closed through this handle.
  // Its code loads with the first opening: until then the wish waits, and
  // what is typed meanwhile goes into its query (paletteTyping); the palette
  // opens with both once mounted (attachPalette), its field focused.
  const palette = useRef<PaletteHandle | null>(null);
  const paletteWish = useRef<PaletteOpenOptions | null>(null);
  const paletteTyping = useRef<(() => void) | null>(null);
  const [paletteMounted, setPaletteMounted] = useState(false);
  const attachPalette = useCallback((handle: PaletteHandle | null) => {
    palette.current = handle;
    if (!handle) return;
    paletteTyping.current?.();
    const wish = paletteWish.current;
    paletteWish.current = null;
    if (wish) handle.open(wish);
  }, []);
  const openSearch = useCallback((options?: PaletteOpenOptions) => {
    if (palette.current) return palette.current.open(options);
    paletteWish.current = { ...paletteWish.current, ...options };
    setPaletteMounted(true);
    if (paletteTyping.current) return;
    const typed = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || !paletteWish.current) return;
      const query = paletteWish.current.query ?? "";
      if (e.key === "Escape") {
        paletteWish.current = null;
        stop();
        return;
      }
      if (e.key === "Backspace") paletteWish.current = { ...paletteWish.current, query: query.slice(0, -1) };
      else if (e.key.length === 1) paletteWish.current = { ...paletteWish.current, query: query + e.key };
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // Should the code never come (offline without it), typing works again.
    const timer = window.setTimeout(() => stop(), 10_000);
    const stop = () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", typed, true);
      paletteTyping.current = null;
    };
    window.addEventListener("keydown", typed, true);
    paletteTyping.current = stop;
  }, []);
  const searchOpen = () => !!palette.current?.isOpen();
  return { palette, attachPalette, paletteMounted, openSearch, searchOpen };
}
export type PaletteHandleState = ReturnType<typeof usePaletteHandle>;
