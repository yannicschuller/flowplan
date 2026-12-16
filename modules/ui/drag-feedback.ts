// What a drag tells the person besides the copy under the finger (#777):
// a light tick of the phone whenever the drop target changes and a
// "success" once the drop is committed – the way the native apps answer a
// drag (AppFlowy, Anytype). Only the iPhone/Android app has haptics
// (modules/ui/native-app.ts); in a browser, and on the desktop, nothing happens.
// Also the equality the drag callers use so a hint that did not change
// does not render again.
import { nativeApp } from "@/modules/ui/native-app";

type Haptic = "light" | "success";

function haptic(kind: Haptic) {
  try {
    nativeApp()?.haptic?.(kind);
  } catch {}
}

/**
 * A ticker for one drag: call it with the key of the current drop target
 * (null: none) as often as the target is looked up; it ticks once per
 * change to another target, never for the same one twice in a row and not
 * for the target the drag starts over (the lift has ticked already).
 */
export function dropTicker(tick: () => void = () => haptic("light")) {
  let started = false;
  let last: string | null = null;
  return (key: string | null) => {
    if (!started) {
      started = true;
      last = key;
      return;
    }
    if (key === last) return;
    last = key;
    if (key !== null) tick();
  };
}

/** The drop went through: a "success" tick in the app. */
export function dropCommitted() {
  haptic("success");
}

/**
 * Whether two flat hints (records of strings, numbers, booleans or
 * undefined) say the same: a state setter keeps the old one then, so the
 * view does not render for a pointer that moved within its target.
 */
export function sameHint<T extends Record<string, string | number | boolean | undefined>>(a: T | null, b: T | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const x: Record<string, string | number | boolean | undefined> = a,
    y: Record<string, string | number | boolean | undefined> = b;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const key of keys) if (x[key] !== y[key]) return false;
  return true;
}

/**
 * Answers remembered for one drag (#777): `compute` runs once per key while
 * `version` (e.g. the editor's document) stays the same object; a new
 * version forgets them all. The block drag asks whether its blocks fit at
 * a boundary – a whole ProseMirror transaction – a dozen times per lookup.
 */
export function dragMemo<V, Version extends object = object>() {
  let version: Version | undefined = undefined;
  let answers = new Map<string, { value: V }>();
  return (now: Version, key: string, compute: () => V): V => {
    if (now !== version) {
      version = now;
      answers = new Map();
    }
    const cached = answers.get(key);
    if (cached) return cached.value;
    const answer = compute();
    answers.set(key, { value: answer });
    return answer;
  };
}

/** A setter's updater that keeps the previous hint when it says the same. */
export function keepSame<T extends Record<string, string | number | boolean | undefined>>(next: T | null) {
  return (previous: T | null) => (sameHint(previous, next) ? previous : next);
}
