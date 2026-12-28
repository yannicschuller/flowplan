"use client";
// The header row of a database table stays at the top of whatever scrolls
// the table vertically – the page, a document with the table inline, a
// frame of the split view, a dialog (#287). The table scrolls sideways in
// its own scroller, so `position: sticky` cannot do it (modules/databases/sticky-head.ts);
// the header cells are moved down by `--sticky-head-y` on the `thead`
// instead (app/globals.css). They stay the real `th` and keep scrolling
// sideways with the body. Only the header and a few boxes are measured,
// once per frame while something scrolls: no work per row.
// Where the browser has scroll-driven animations the offset is an animation
// on the vertical scroller's scroll timeline (#1180, stickyHeadRange(),
// modules/databases/ui/sticky-timeline.ts): the browser moves the header in the same
// frame as the rows – moved by script a frame later it slid into the rows
// (or out of view) while a large table scrolled.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useState } from "react";
import { stickLine, stickyHeadOffset, stickyHeadRange, type TopBar } from "@/modules/databases/sticky-head";
import { canScrollDrive, nameTimeline, timelineElement, timelineScrollTop, unnameTimeline, writeRange } from "./sticky-timeline";

// The custom properties of the range (app/globals.css).
const HEAD_RANGE = ["--sticky-head-start", "--sticky-head-end", "--sticky-head-lift"] as const;

// Bars that stick to the top of a scroller themselves: the header sticks
// below them (formatting toolbar, dialog heading, a sheet's handle, the bar
// of a record opened as a page, the view's tools of a table on a phone –
// #1013 – while they are not slid away). A formatting toolbar resting while
// one works in a linked database (#1347) is out of sight: not counted.
const TOP_BARS = ".editor-toolbar:not(.editor-toolbar-resting), .modal-heading, .sheet-handle, .record-page-bar, .phone-tools";
// What stands beside the bar: the table's scroller, or the frame around it
// (modules/databases/ui/scroll-fade.tsx).
const tableBlock = (scroll: HTMLElement) => scroll.closest<HTMLElement>(".scroll-fade") ?? scroll;
// The bar of the selected records above this table (#1829): it sticks below
// those bars, the header below it.
function selectionBar(scroll: HTMLElement): HTMLElement | null {
  for (let el = tableBlock(scroll).previousElementSibling; el; el = el.previousElementSibling)
    if (el instanceof HTMLElement && el.matches(".bulk-toolbar")) return getComputedStyle(el).position === "sticky" ? el : null;
  return null;
}
const SCROLLS = /^(auto|scroll|overlay)$/;

/** The nearest ancestor that really scrolls vertically, or null for the window. */
function verticalScroller(from: HTMLElement): HTMLElement | null {
  for (let el = from.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && SCROLLS.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

/** A ref callback for the `<table>`; it may mount later (switching views). */
export function useStickyTableHead() {
  const [el, setTable] = useState<HTMLTableElement | null>(null);
  useSubscription(() => {
    const scroll = el?.parentElement;
    if (!el || !scroll) return () => {};
    let frame = 0;
    let shown = 0;
    let shownOn: HTMLElement | null = null;
    // The bars of the current scroller, looked up again at most once a second.
    let bars: { scroller: HTMLElement | null; list: HTMLElement[]; at: number } | null = null;
    const topBars = (scroller: HTMLElement | null) => {
      const now = performance.now();
      if (!bars || bars.scroller !== scroller || now - bars.at > 1000) {
        const root: ParentNode = scroller || document;
        bars = {
          scroller,
          at: now,
          list: [...root.querySelectorAll<HTMLElement>(TOP_BARS)].filter((bar) => !el.contains(bar) && !bar.contains(el)),
        };
      }
      return bars.list;
    };
    // The element whose scroll timeline the animation follows (#1180).
    let timelineOn: HTMLElement | null = null;
    // True when the timeline moved from one element to another: a running
    // animation may stay on the old one (the name is looked up when the
    // animation starts), so the caller restarts it a frame later.
    const follow = (scroller: HTMLElement | null) => {
      if (scroller === timelineOn) return false;
      const moved = !!timelineOn && !!scroller;
      if (timelineOn) unnameTimeline(timelineOn);
      timelineOn = scroller;
      if (scroller) nameTimeline(scroller);
      return moved;
    };
    const set = (y: number, scrollDriven = false) => {
      const head = el.tHead;
      if (!head) return;
      // Unchanged (to a quarter pixel) on the same header: nothing to write.
      if (head === shownOn && y > 0 === shown > 0 && Math.abs(y - shown) < 0.25 && head.hasAttribute("data-stuck") === y > 0) return;
      shown = y;
      shownOn = head;
      if (y > 0) {
        if (scrollDriven) head.style.removeProperty("--sticky-head-y");
        else head.style.setProperty("--sticky-head-y", `${y}px`);
        head.dataset.stuck = "";
      } else {
        head.style.removeProperty("--sticky-head-y");
        delete head.dataset.stuck;
      }
    };
    const update = () => {
      frame = 0;
      const head = el.tHead;
      if (!head || !el.isConnected) return;
      const scroller = verticalScroller(scroll);
      const box = el.getBoundingClientRect();
      if (!box.height) return set(0);
      // The header row's own top (the cells move, the thead box does not):
      // below the table's top by half a collapsed border.
      const headTop = head.getBoundingClientRect().top;
      let top = 0;
      if (scroller) {
        const s = scroller.getBoundingClientRect();
        top = s.top + scroller.clientTop;
        // Not in view at all: nothing to stick.
        if (box.bottom < top || box.top > s.bottom) return set(0);
      }
      const list: TopBar[] = [];
      for (const bar of topBars(scroller)) {
        const r = bar.getBoundingClientRect();
        if (r.height && r.right > box.left && r.left < box.right) list.push({ top: r.top, bottom: r.bottom });
      }
      let line = stickLine(top, list);
      const selection = selectionBar(scroll);
      if (selection) {
        const under = `${Math.max(0, Math.round(line - top))}px`;
        if (selection.style.getPropertyValue("--bulk-top") !== under) selection.style.setProperty("--bulk-top", under);
        // It is above the header, so it already sticks when the header
        // gets there: the line holds before that, too.
        line += selection.offsetHeight;
      }
      const foot = el.tFoot;
      const measured = {
        headTop,
        headHeight: head.offsetHeight,
        bodyEnd: foot ? foot.getBoundingClientRect().top : box.bottom,
        line,
      };
      const scrollDriven = canScrollDrive();
      if (scrollDriven) {
        const timeline = timelineElement(scroll, scroller);
        if (follow(timeline)) {
          // Moved (the pane began to scroll): off now, on again next frame.
          writeRange(head, HEAD_RANGE, null);
          schedule();
          return;
        }
        const scrollTop = timelineScrollTop(timeline);
        writeRange(head, HEAD_RANGE, stickyHeadRange({ scrollTop, ...measured }));
      }
      set(stickyHeadOffset(measured), scrollDriven);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    // Every scroll on the page (captured: scroll does not bubble), so
    // nested scrollers – a frame, a dialog, a document – are covered without
    // knowing which one moves the table.
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    // A bar that slides in or away (the phone's tools) moves without a
    // scroll: once more when it is in place.
    document.addEventListener("transitionend", schedule, { capture: true, passive: true });
    const sizes = new ResizeObserver(schedule);
    sizes.observe(el);
    sizes.observe(scroll);
    // The selection's bar comes and goes without a scroll.
    const siblings = new MutationObserver(schedule);
    const beside = tableBlock(scroll).parentElement;
    if (beside) siblings.observe(beside, { childList: true });
    schedule();
    return () => {
      document.removeEventListener("scroll", schedule, { capture: true });
      document.removeEventListener("transitionend", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      sizes.disconnect();
      siblings.disconnect();
      if (frame) cancelAnimationFrame(frame);
      follow(null);
      if (el.tHead) writeRange(el.tHead, HEAD_RANGE, null);
    };
  }, [el]);
  return setTable;
}
