// Menus that belong to something in a scrolled document – the text menu
// over a selection (#1186), a block's menu (#1187) – move with it while the
// document scrolls, in the same frame (components/scroll-follow.ts). They
// stay fixed on the screen, inside a layer that a scroll-driven animation
// on the document's scroll timeline moves by what the document scrolled
// since they were placed. Placed fixed and moved by a scroll handler, they
// showed a frame (or several) late: they stayed put while the text scrolled
// on, covered other lines, then jumped. The arithmetic of that, in window
// coordinates throughout.

export type Box = { left: number; top: number; right: number; bottom: number };
export type Point = { x: number; y: number };

// The animation runs over this many pixels of scrolling: the layer moves up
// by exactly what the document scrolls (keyframes in app/globals.css,
// `scroll-follow`), however long the document is.
export const FOLLOW_RANGE = 100000;

// How far the layer is moved at a scroll offset, when it was placed at
// `from` (also what the script writes where the browser cannot animate on
// scroll).
export function followShift(from: number, scrollTop: number): number {
  return from - scrollTop;
}
// What the animation shows at a scroll offset: keyframes from `from` to
// `from - FOLLOW_RANGE` over the scroll offsets 0 … FOLLOW_RANGE.
export function animatedShift(from: number, scrollTop: number): number {
  const progress = scrollTop / FOLLOW_RANGE;
  return from + (from - FOLLOW_RANGE - from) * progress;
}

// A point on the screen as left/top in a layer whose origin is at `origin`.
export function toLayer(at: Point, origin: Point): Point {
  return { x: at.x - origin.x, y: at.y - origin.y };
}

export function union(a: Box | null, b: Box): Box {
  if (!a) return b;
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

// The band (insets from the window's top and bottom) a following menu is
// cut to: the scroll container's visible height, so a menu whose text
// scrolls out of view goes with it instead of covering the bars above and
// below – but never less than where the menu was placed (a block menu may
// open over the page's top bar).
export function followClip(
  scroller: Box | null,
  placed: Box,
  viewportHeight: number,
): { top: number; bottom: number } {
  if (!scroller) return { top: 0, bottom: 0 };
  const top = Math.min(scroller.top, placed.top),
    bottom = Math.max(scroller.bottom, placed.bottom);
  return {
    top: Math.max(0, top),
    bottom: Math.max(0, viewportHeight - bottom),
  };
}

// The shift that keeps [start, start + size] between min and max; a size
// larger than the room starts at min.
export function keepInside(
  start: number,
  size: number,
  min: number,
  max: number,
): number {
  if (start < min || size > max - min) return min - start;
  if (start + size > max) return max - start - size;
  return 0;
}

// Whether something from top to bottom shows in the area at all.
export function inView(
  top: number,
  bottom: number,
  area: { top: number; bottom: number },
): boolean {
  return bottom > area.top && top < area.bottom;
}

// Whether a new place differs from the last one enough to write it.
export function moved(last: Point | null, next: Point): boolean {
  return (
    !last ||
    Math.abs(last.x - next.x) > 0.25 ||
    Math.abs(last.y - next.y) > 0.25
  );
}
