"use client";
// A long press by a finger opens what a right click opens (touch screens
// send no right click): the views' tabs and chips of a database, the tabs
// and groups of a frame, the pages of an overview.
import { useEffect, useRef } from "react";
import { haptic } from "@/lib/haptics";

/** How long a finger rests on something before it is selected or its menu opens. */
export const LONG_PRESS_MS = 480;

// React's events and the document's own ones alike.
type Press = { clientX: number; clientY: number; pointerType: string; isPrimary: boolean };
type Point = { clientX: number; clientY: number };

/**
 * A long press by a finger (not the mouse) on one of several elements:
 * `bind(id)` gives an element the handlers, `swallowed()` tells its click
 * that the press already happened (the click that ends it does nothing).
 * A finger that moves (the row scrolls) is no press, and `cancel()` ends one
 * that became something else (a drag); the browser's own long-press menu
 * (Android) and a right-click open the same.
 */
export function useLongPress(onPress: (id: string, at: { x: number; y: number }) => void) {
  const press = useRef(onPress);
  useEffect(() => {
    press.current = onPress;
  });
  const state = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const swallow = useRef(false);
  const stop = () => {
    if (state.current) clearTimeout(state.current.timer);
    state.current = null;
  };
  useEffect(() => stop, []);
  const fire = (id: string, at: { x: number; y: number }) => {
    // Only a finger's press ends in a click; after a right-click the next
    // one (the Enter key) is meant.
    swallow.current = !!state.current;
    stop();
    haptic("light");
    press.current(id, at);
  };
  return {
    bind: (id: string) => ({
      onPointerDown: (e: Press) => {
        swallow.current = false;
        stop();
        if (e.pointerType === "mouse" || !e.isPrimary) return;
        const at = { x: e.clientX, y: e.clientY };
        state.current = { ...at, timer: setTimeout(() => fire(id, at), LONG_PRESS_MS) };
      },
      onPointerMove: (e: Point) => {
        const s = state.current;
        if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) stop();
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      // The lift that ends a press sends no mouse events: they would land on
      // the open menu's scrim or take the focus out of it.
      onTouchEnd: (e: { cancelable: boolean; preventDefault: () => void }) => {
        if (swallow.current && e.cancelable) e.preventDefault();
      },
      onContextMenu: (e: Point & { preventDefault: () => void; stopPropagation: () => void }) => {
        e.preventDefault();
        e.stopPropagation();
        // The press opened it already.
        if (swallow.current) return;
        fire(id, { x: e.clientX, y: e.clientY });
      },
    }),
    swallowed: () => {
      const was = swallow.current;
      swallow.current = false;
      return was;
    },
    cancel: stop,
  };
}
