// The split view's layout (#279, #910): the two frames side by side or
// stacked top and bottom, and the share the first one takes – kept per
// device (localStorage), the share once per direction. Since #993 the
// frames' arrangement is a tree kept with the tabs (lib/split-tree.ts); the
// stored direction and share only migrate layouts kept before it, and the
// divider's keys and pointer here serve every divider of the tree.
export type SplitDirection = "side" | "stacked";

// The share of the width (side by side) or height (stacked) the first frame
// takes, in percent.
export const SPLIT_MIN = 25,
  SPLIT_MAX = 75;
// The limits of a divider in percent (#993: from the frames' minimum sizes).
export type SplitLimits = { min: number; max: number };
const DEFAULT_LIMITS: SplitLimits = { min: SPLIT_MIN, max: SPLIT_MAX };
export const clampSplit = (value: number, limits: SplitLimits = DEFAULT_LIMITS) => Math.round(Math.min(limits.max, Math.max(limits.min, value)));

export const SPLIT_DIRECTION_KEY = "flowplan-split-direction";
// The side-by-side key is the one from before #910.
export const splitRatioKey = (direction: SplitDirection) => (direction === "stacked" ? "flowplan-split-ratio-stacked" : "flowplan-split-ratio");
export const parseSplitDirection = (stored: string | null | undefined): SplitDirection => (stored === "stacked" ? "stacked" : "side");
// A stored share: clamped, 50 when missing or unreadable.
export const parseSplitRatio = (stored: string | null | undefined) => {
  const value = Number(stored);
  return stored && Number.isFinite(value) && value > 0 ? clampSplit(value) : 50;
};

// Stacking needs a window this high (each frame keeps room for its tab bar,
// the page's head and some content); lower, the frames stay side by side.
export const STACK_MEDIA = "(min-height: 600px)";

// The divider's keys: ←/→ side by side, ↑/↓ stacked (Shift: bigger steps),
// Home/End the limits, Enter halves. null: not the divider's key.
export function splitKeyValue(key: string, shift: boolean, value: number, direction: SplitDirection, limits: SplitLimits = DEFAULT_LIMITS): number | null {
  const step = shift ? 10 : 2;
  const [less, more] = direction === "stacked" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  const next = key === less ? value - step : key === more ? value + step : key === "Home" ? limits.min : key === "End" ? limits.max : key === "Enter" ? 50 : null;
  return next === null ? null : clampSplit(next, limits);
}

// The share at a pointer position inside the frames' box.
export function splitAtPointer(
  box: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
  direction: SplitDirection,
  limits: SplitLimits = DEFAULT_LIMITS,
): number | null {
  const size = direction === "stacked" ? box.height : box.width;
  if (!size) return null;
  return clampSplit(((direction === "stacked" ? y - box.top : x - box.left) / size) * 100, limits);
}

// The limits of a divider between two frames that together measure `size`
// pixels along it: each keeps `minimum` pixels and at least SPLIT_MIN
// percent; with too little room for that, both halves stay as they are.
export function splitLimits(size: number, minimum: number): SplitLimits {
  const min = size > 0 ? Math.min(50, Math.max(SPLIT_MIN, Math.ceil((minimum / size) * 100))) : 50;
  return { min, max: 100 - min };
}
