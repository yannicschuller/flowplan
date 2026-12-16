import { useCallback, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import type { ShellFrames } from "../frames/use-shell-frames";
export function useTreeHandle({ frames }: { frames: ShellFrames }) {
  "use no memo";
  const { mobile } = frames;
  // Ends a page drag by the handle (startTreeHandleDrag) quietly.
  const treeHandleEnd = useRef<(() => void) | null>(null);
  const treeHandleDropRef = useRef((_source: string, _x: number, _y: number) => {});
  // The row marked as the drop target of a page dragged by its handle:
  // marked on the element itself, so the drag re-renders nothing (#637).
  const treeMark = useRef<{ row: HTMLElement; mark: string } | null>(null);
  // Whether the last press on a row of the tree was a finger.
  const rowPressedByTouch = useRef(false);
  // A page drag by the handle ends with the workspace (no stray drop marks), by the sidebar's ref.
  const endTreeHandleWithSidebar = useCallback(() => () => treeHandleEnd.current?.(), []);
  // … and with the phone's drawer (#637).
  useLayoutSync(() => {
    if (!mobile) treeHandleEnd.current?.();
  }, [mobile]);
  return { treeHandleEnd, treeHandleDropRef, treeMark, rowPressedByTouch, endTreeHandleWithSidebar };
}
export type TreeHandle = ReturnType<typeof useTreeHandle>;
