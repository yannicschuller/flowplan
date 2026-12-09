"use client";
// The numbers shown while holding a digit chord (lib/workspace-shortcuts.ts,
// #991): the workspaces, the favourites, in the desktop app the tabs.
// One set of listeners for the whole page, started by the first component
// that asks; the badges themselves are aria-hidden (the shortcuts are in
// the keyboard shortcuts dialog and the titles).
import { useSyncExternalStore } from "react";
import { activeKeymap, isMacPlatform } from "@/lib/keymap";
import { desktopApp } from "@/lib/native-app";
import { HOLD_IDLE, HOLD_MS, holdElapsed, holdKeyDown, holdKeyUp, type HeldChord, type HoldState } from "@/lib/workspace-shortcuts";

let state: HoldState = HOLD_IDLE;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function set(next: HoldState) {
  const shownBefore = state.shown;
  if (next.armed !== state.armed) {
    if (timer) clearTimeout(timer);
    timer = next.armed ? setTimeout(() => set(holdElapsed(state)), HOLD_MS) : null;
  }
  state = next;
  if (next.shown !== shownBefore) listeners.forEach((listener) => listener());
}
const reset = () => set(HOLD_IDLE);
const down = (e: KeyboardEvent) => set(holdKeyDown(state, e, isMacPlatform(), !!desktopApp(), activeKeymap()));
const up = (e: KeyboardEvent) => set(holdKeyUp(state, e));
const pointer = () => {
  if (state.armed || state.shown) set({ armed: null, shown: null, spoiled: true });
};
const visibility = () => {
  if (document.visibilityState !== "visible") reset();
};

function subscribe(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", visibility);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("pointerdown", pointer, true);
    window.removeEventListener("blur", reset);
    document.removeEventListener("visibilitychange", visibility);
    reset();
  };
}

/** Which numbers to show now: "workspaces", "tabs", "favorites" or none. */
export function useHeldKeys(): HeldChord {
  return useSyncExternalStore(
    subscribe,
    () => state.shown,
    () => null,
  );
}

/** A number shown while its keys are held (aria-hidden: the shortcut is in the titles and the dialog). */
export function HeldKeyBadge({ chord, number }: { chord: Exclude<HeldChord, null>; number: number | null }) {
  const held = useHeldKeys();
  if (held !== chord || !number) return null;
  return (
    <kbd className="shortcut-badge" aria-hidden="true">
      {number}
    </kbd>
  );
}
