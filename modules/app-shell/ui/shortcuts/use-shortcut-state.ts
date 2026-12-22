import { type ShortcutAction } from "@/modules/ui/keymap";
import { useState, useRef } from "react";
export function useShortcutState() {
  "use no memo";
  const toggleReadingRef = useRef(() => {});
  // What a global shortcut does (set each render, see runShortcut).
  const shortcutRef = useRef((_action: ShortcutAction) => {});
  // The hint toast of a pending key sequence ("G …", #967).
  const sequenceHint = useRef<number | null>(null);
  const printOpenPageRef = useRef(() => {});
  const printOpenPage = () => printOpenPageRef.current();
  // The keyboard shortcut overlay ("?", ⌘/, command, sidebar).
  const [shortcuts, setShortcuts] = useState(false);
  // The overlay's code loads with its first opening; kept mounted after.
  const [shortcutsMounted, setShortcutsMounted] = useState(false);
  if (shortcuts && !shortcutsMounted) setShortcutsMounted(true);
  // The favourites in the order the sidebar shows them, as what a click on each does (the favourite chord, modules/app-shell/workspace-shortcuts.ts).
  const favoriteOpenersRef = useRef<(() => void)[]>([]);
  return { toggleReadingRef, shortcutRef, sequenceHint, printOpenPageRef, printOpenPage, shortcuts, setShortcuts, shortcutsMounted, favoriteOpenersRef };
}
export type ShortcutState = ReturnType<typeof useShortcutState>;
