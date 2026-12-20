// The arithmetic of pull to refresh (modules/ui/ui/pull-to-refresh.tsx, #1354):
// how far the indicator follows the finger and when letting go refreshes.
// Pure, for the tests.

/** Pulled this far (after the resistance) letting go refreshes. */
export const PULL_THRESHOLD = 64;
/** The indicator never comes further down than this. */
export const PULL_MAX = 104;
/** Where it waits while the list reloads. */
export const PULL_HOLD = 52;
/** A finger must move this far down before a pull starts (a tap, a
 *  sideways swipe and a scroll up stay what they are). */
export const PULL_SLOP = 10;

/** The finger's way that gives about two thirds of PULL_MAX. */
const PULL_STRETCH = 160;

/** The indicator's way down for the finger's: it follows less and less
 *  the further the finger goes, never past PULL_MAX (a rubber band). About
 *  160 px of finger arm it. */
export function pullDistance(finger: number): number {
  if (!(finger > 0)) return 0;
  return Math.round(PULL_MAX * (1 - Math.exp(-finger / PULL_STRETCH)));
}

/** Whether letting go at this way down refreshes. */
export const pullArmed = (distance: number) => distance >= PULL_THRESHOLD;

/** Whether a move starts a pull: down, more down than sideways, past the
 *  slop, with the list at its top. */
export function startsPull(dx: number, dy: number, scrollTop: number): boolean {
  return scrollTop <= 0 && dy > PULL_SLOP && dy > Math.abs(dx) * 1.5;
}
