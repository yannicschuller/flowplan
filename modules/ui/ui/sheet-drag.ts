"use client";
// Sheets on phones follow the finger down and close when let go far or fast
// enough (modules/ui/sheet-drag.ts has the arithmetic): bottom sheets of dialogs
// (Modal with `sheet`, modules/ui/ui/ui.tsx) and the sheets of tools such as
// the whiteboard's. The gesture starts on the grab handle (always) or
// anywhere in the sheet while its content is scrolled to the top and the
// finger moves down; otherwise the content scrolls as before. The sheet
// springs back when let go early, can be caught again while it moves, and
// closes through the same path as Escape and the app's back
// (modules/settings-kit/app-back.ts): `onDismiss` is the dialog's own close.
// The gesture itself (modules/ui/ui/sheet-gesture.ts) loads when a sheet first
// opens, not with every page that has dialogs.
import { useEffectEvent } from "react";
import { useSubscription } from "./effects";
import type { SheetDragOptions } from "./sheet-drag-shared";

export type { SheetDragOptions } from "./sheet-drag-shared";
export { SHEET_HANDLE } from "./sheet-drag-shared";

function attachWhenLoaded(element: HTMLElement, options: () => SheetDragOptions) {
  let detach: (() => void) | null = null,
    gone = false;
  import("./sheet-gesture").then(
    ({ attachSheetDrag }) => {
      if (!gone) detach = attachSheetDrag(element, options);
    },
    () => {
      if (!gone && navigator.onLine) console.debug("Sheet gestures unavailable");
    },
  );
  return () => {
    gone = true;
    detach?.();
  };
}

// Attaches the gesture while `element` is there and `enabled`.
export function useSheetDrag(element: HTMLElement | null, enabled: boolean, options: SheetDragOptions) {
  const dragOptions = useEffectEvent(() => options);
  useSubscription(() => {
    if (!element || !enabled) return () => {};
    return attachWhenLoaded(element, () => dragOptions());
  }, [element, enabled]);
}
