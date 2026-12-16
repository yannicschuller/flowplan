import { type PaletteHandle, type PaletteOpenOptions } from "./command-palette";
import { useCallback, useRef } from "react";
export function usePaletteHandle() {
  "use no memo";
  // The quick search and command palette (modules/app-shell/ui/command-palette.tsx):
  // its state is its own, so opening it and typing in it never re-render
  // the workspace (#610). Opened and closed through this handle.
  const palette = useRef<PaletteHandle>(null);
  const openSearch = useCallback((options?: PaletteOpenOptions) => palette.current?.open(options), []);
  const searchOpen = () => !!palette.current?.isOpen();
  return { palette, openSearch, searchOpen };
}
export type PaletteHandleState = ReturnType<typeof usePaletteHandle>;
