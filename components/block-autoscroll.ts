"use client";
// Scrolling while a block is dragged (#1315): the handle's drag in the
// document (components/document-block-controls.tsx) and the rows of
// "Blöcke anordnen" (components/block-arrange.tsx). The arithmetic is in
// lib/block-autoscroll.ts.
import { autoScrollStep, autoScrollVelocity, visibleBand, type Band } from "@/lib/block-autoscroll";

/** The nearest ancestor of `el` (or `el` itself) that scrolls up and down. */
export function scrollParent(el: Element | null): HTMLElement | null {
  for (let node = el instanceof HTMLElement ? el : el?.parentElement ?? null; node; node = node.parentElement)
    if (node.scrollHeight > node.clientHeight + 1 && /(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY)) return node;
  return null;
}

// What covers the page from below on a phone: the tab bar and the toolbar
// docked on the keyboard (both fixed); the keyboard itself is outside the
// visual viewport.
function coverTops(): number[] {
  const tops: number[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(".mobile-tab-bar, .editor-toolbar")) {
    if (getComputedStyle(el).position !== "fixed") continue;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.width > 0 && rect.top < window.innerHeight) tops.push(rect.top);
  }
  return tops;
}

/**
 * The visible band of `scroller` (the window without one). Covers count
 * only for the page itself, not for a list in a dialog above them.
 */
export function bandOf(scroller: HTMLElement | null, covered = true): Band {
  const vv = window.visualViewport;
  const viewport = vv && vv.scale < 1.01 ? { top: vv.offsetTop, bottom: vv.offsetTop + vv.height } : { top: 0, bottom: window.innerHeight };
  const box = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  return visibleBand({ top: box.top, bottom: box.bottom }, viewport, covered ? coverTops() : []);
}

/**
 * Scrolls every frame while `pointer()` reports a finger (or mouse) in an
 * edge zone of `scroller()`'s visible band; `scrolled` runs after each
 * step (to find the drop place again). Returns a function that stops.
 */
export function autoScroll(options: {
  pointer: () => number | null;
  scroller: () => HTMLElement | null;
  covered?: boolean;
  // Without a scroller: the window scrolls (the page), or nothing (a list
  // in a dialog that fits).
  window?: boolean;
  scrolled?: () => void;
}): () => void {
  let frame = 0,
    last = 0,
    carry = 0;
  const tick = (now: number) => {
    const y = options.pointer();
    const elapsed = last ? now - last : 16;
    last = now;
    const element = y === null ? null : options.scroller();
    if (y === null || (!element && options.window === false)) carry = 0;
    else {
      const velocity = autoScrollVelocity(y, bandOf(element, options.covered !== false));
      const next = autoScrollStep(velocity, elapsed, carry);
      carry = next.carry;
      if (next.step) {
        const before = element ? element.scrollTop : window.scrollY;
        if (element) element.scrollTop += next.step;
        else window.scrollBy(0, next.step);
        const after = element ? element.scrollTop : window.scrollY;
        // At the end of the page: nothing left over to carry.
        if (after === before) carry = 0;
        else options.scrolled?.();
      }
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}
