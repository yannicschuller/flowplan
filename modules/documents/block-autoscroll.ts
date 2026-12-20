// Scrolling the page while a block is dragged (#1315): the arithmetic of
// modules/documents/ui/block-autoscroll.ts, without the DOM (tests/block-autoscroll.test.ts).
//
// The edge zones are measured against the part of the scroller a person
// actually sees – on a phone the visual viewport, without the tab bar, the
// toolbar docked on the keyboard and the keyboard itself (in the iOS app
// the shell keeps its full height behind the keyboard, modules/app-shell/shell-viewport.ts,
// so the scroller's own bottom edge lay behind it). The speed is in pixels
// per millisecond, so a 120 Hz screen scrolls as fast as a 60 Hz one, and it
// grows with how deep the finger is in the zone: a slow creep at its inner
// edge, quick at the screen's edge.

/** The zone at each end of the visible band where the page scrolls. */
export const AUTO_SCROLL_ZONE = 64;
/** Pixels per millisecond at the zone's inner edge … */
export const AUTO_SCROLL_MIN = 0.1;
/** … and at the visible band's edge or beyond it. */
export const AUTO_SCROLL_MAX = 1.5;

export type Band = { top: number; bottom: number };

/**
 * The part of a scroller that shows: its own box, cut to the visual
 * viewport (`viewport`, in the same window coordinates) and above
 * everything that covers it from below (the tops of the tab bar, a docked
 * toolbar …; `covers`). Never less than 1 px tall.
 */
export function visibleBand(scroller: Band, viewport: Band | null, covers: number[] = []): Band {
  let top = scroller.top,
    bottom = scroller.bottom;
  if (viewport) {
    top = Math.max(top, viewport.top);
    bottom = Math.min(bottom, viewport.bottom);
  }
  for (const cover of covers) if (Number.isFinite(cover) && cover > top) bottom = Math.min(bottom, cover);
  return { top, bottom: Math.max(top + 1, bottom) };
}

/**
 * How fast the page scrolls with the finger at `y`: negative upwards,
 * positive downwards, 0 in the calm middle. The zone shrinks in a short
 * band so its middle always stays calm; the speed rises with the square of
 * the depth, so the first pixels into the zone only creep.
 */
export function autoScrollVelocity(y: number, band: Band, zone = AUTO_SCROLL_ZONE, min = AUTO_SCROLL_MIN, max = AUTO_SCROLL_MAX): number {
  const size = Math.max(1, Math.min(zone, (band.bottom - band.top) / 4));
  const speed = (depth: number) => {
    const share = Math.min(1, Math.max(0, depth) / size);
    return min + (max - min) * share * share;
  };
  if (y < band.top + size) return -speed(band.top + size - y);
  if (y > band.bottom - size) return speed(y - (band.bottom - size));
  return 0;
}

/**
 * The whole pixels to scroll after `elapsed` ms at `velocity`, with what is
 * left over carried into the next frame (scrollTop takes whole pixels in
 * some browsers: a slow creep would never move). A long pause (a frame the
 * page skipped, a tab in the background) counts as at most 50 ms.
 */
export function autoScrollStep(velocity: number, elapsed: number, carry = 0): { step: number; carry: number } {
  if (!velocity) return { step: 0, carry: 0 };
  const exact = velocity * Math.min(50, Math.max(0, elapsed)) + carry;
  const step = Math.trunc(exact);
  return { step, carry: exact - step };
}
