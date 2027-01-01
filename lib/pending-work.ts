// Work somebody waits for after a press and that nothing on the screen shows
// yet: the code of a dialog, a panel, a tool that loads with its first use
// (components/load-view.tsx). The line at the top edge (components/
// progress-line.tsx) shows once it takes longer than a moment.
//
// Only what follows a press counts: what loads ahead or refreshes by itself
// is nobody's wait. Nor does work with a placeholder of its own
// (lib/placeholder-chain.ts): one sign for one thing.
import { placeholderShownSince } from "./placeholder-chain";

// Before the line shows; most parts are there sooner.
const SHOW_MS = 300;
// How long after a press work still counts as its answer.
const PRESS_MS = 2_000;
// Nothing keeps the line for longer: what hangs has lost its connection.
const LIMIT_MS = 20_000;
// A dialog whose own parts load next keeps the line instead of a second one.
const NEXT_MS = 50;

// Begun when, and from when on it shows.
const pending = new Map<symbol, { at: number; due: number }>();
const listeners = new Set<() => void>();
let pressed = -Infinity;
let shown = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function look() {
  const now = performance.now();
  const work = [...pending.values()];
  const next = work.some(({ at, due }) => due <= now && !placeholderShownSince(at));
  // Until the next one is due; behind a placeholder its work may outlast it.
  timer = work.length ? setTimeout(look, Math.min(SHOW_MS, ...work.map(({ due }) => due - now).filter((rest) => rest > 0))) : undefined;
  if (shown === next) return;
  shown = next;
  listeners.forEach((listener) => listener());
}
function finish(id: symbol) {
  if (!pending.delete(id) || pending.size) return;
  clearTimeout(timer);
  timer = shown ? setTimeout(look, NEXT_MS) : undefined;
}

/** Begins work and returns what ends it. Safe while rendering: the line
 *  follows later. */
export function beginWork(): () => void {
  const at = performance.now();
  if (!pending.size && !shown && at - pressed > PRESS_MS) return () => {};
  const id = Symbol();
  const wait = shown ? 0 : SHOW_MS;
  if (!pending.size) {
    clearTimeout(timer);
    timer = setTimeout(look, wait);
  }
  pending.set(id, { at, due: at + wait });
  const limit = setTimeout(finish, LIMIT_MS, id);
  return () => {
    clearTimeout(limit);
    finish(id);
  };
}

export const workShown = () => shown;
export function subscribeWork(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const PRESSES = ["pointerdown", "click", "contextmenu", "keydown", "drop", "change"] as const;
/** Follows the presses and the connection while the line has its place
 *  (components/progress-line.tsx). */
export function watchPresses() {
  const press = () => void (pressed = performance.now());
  // A finger that scrolls presses nothing.
  const scrolls = () => void (pressed = -Infinity);
  // Nothing comes any more; each part says so itself.
  const offline = () => [...pending.keys()].forEach(finish);
  const options = { capture: true, passive: true };
  PRESSES.forEach((type) => window.addEventListener(type, press, options));
  window.addEventListener("pointercancel", scrolls, options);
  window.addEventListener("offline", offline);
  return () => {
    PRESSES.forEach((type) => window.removeEventListener(type, press, options));
    window.removeEventListener("pointercancel", scrolls, options);
    window.removeEventListener("offline", offline);
    scrolls();
    offline();
  };
}
