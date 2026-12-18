"use client";
// The scroll timeline that a database table's stuck header and footer move
// on (#1180, modules/databases/ui/sticky-table-head.ts, modules/databases/ui/sticky-table-foot.ts):
// where the browser has scroll-driven animations they are moved by an
// animation over the scroll offsets the script measured, so the browser
// moves them in the same frame as the rows. Moved by script once per frame
// they lagged behind a pane the browser scrolls on its own.
import type { StickyRange } from "@/modules/databases/sticky-foot";

// The scroll timeline header and footer animate on, named on the element that
// scrolls them (the root for the window) through [data-sticky-table-scroll]
// (app/globals.css), counted per element: several tables may scroll in one.
const TIMELINE = "--sticky-table-scroll";
const named = new Map<HTMLElement, number>();
export function nameTimeline(scroller: HTMLElement) {
  const count = named.get(scroller) || 0;
  if (!count) scroller.dataset.stickyTableScroll = "";
  named.set(scroller, count + 1);
}
export function unnameTimeline(scroller: HTMLElement) {
  const count = (named.get(scroller) || 0) - 1;
  if (count > 0) {
    named.set(scroller, count);
    return;
  }
  named.delete(scroller);
  delete scroller.dataset.stickyTableScroll;
}
let scrollDriven: boolean | null = null;
export const canScrollDrive = () =>
  (scrollDriven ??=
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("animation-timeline", TIMELINE) &&
    CSS.supports("animation-range", "0px 1px") &&
    CSS.supports("scroll-timeline", `${TIMELINE} block`));

// The range of one element as custom properties; nothing is written when it
// is unchanged (to a hundredth of a pixel: measured anew every frame).
export function writeRange(target: HTMLElement, names: readonly [string, string, string], range: StickyRange | null) {
  const value = range ? [range.start, range.end, range.lift].map((n) => n.toFixed(2)).join("|") : "";
  if ((target.dataset.stickyRange || "") === value) return;
  if (range) {
    target.style.setProperty(names[0], `${range.start}px`);
    target.style.setProperty(names[1], `${range.end}px`);
    target.style.setProperty(names[2], `${range.lift}px`);
    target.dataset.stickyRange = value;
    target.dataset.stickyScroll = "";
  } else {
    for (const name of names) target.style.removeProperty(name);
    delete target.dataset.stickyRange;
    delete target.dataset.stickyScroll;
  }
}

const SCROLLS = /^(auto|scroll|overlay)$/;

/**
 * The element a table's header and footer animate on: the scroller that
 * really scrolls them (`overflowing`, null for the window); while nothing
 * scrolls yet – a short table, a page of 20, a large database's pane before
 * its records arrived (#383) – the nearest pane that can scroll, unless the
 * page itself does. The timeline was named on the root then and moved to the
 * pane once the table grew (pages switched to "load while scrolling"); an
 * animation that keeps the root's timeline, which never moves, leaves the
 * footer and the sideways scrollbar to scroll away with the rows. Settled on
 * the pane from the start, the timeline does not move; where it still does,
 * the hooks restart their animations (follow()).
 */
export function timelineElement(from: HTMLElement, overflowing: HTMLElement | null): HTMLElement {
  if (overflowing) return overflowing;
  const root = document.scrollingElement || document.documentElement;
  if (root.scrollHeight > root.clientHeight + 1) return document.documentElement;
  for (let el = from.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (SCROLLS.test(getComputedStyle(el).overflowY)) return el;
  }
  return document.documentElement;
}

/** The scroll offset of a timeline element (the root: the page's). */
export function timelineScrollTop(timeline: HTMLElement): number {
  return timeline === document.documentElement ? (document.scrollingElement || document.documentElement).scrollTop : timeline.scrollTop;
}
