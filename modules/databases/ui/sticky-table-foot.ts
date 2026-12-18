"use client";
// The footer of a database table (new row, record count, calculations) and
// its sideways scrollbar stay at the bottom of whatever scrolls the table
// vertically while the table goes on below it (#1099) – in a long table the
// table's own scrollbar and its count were out of view until the end.
//
// The table scrolls sideways in its own scroller, so `position: sticky`
// cannot do it (modules/databases/sticky-foot.ts): the footer cells are moved up by
// `--sticky-foot-y` (app/globals.css), as the header is moved down
// (modules/databases/ui/sticky-table-head.ts). They stay the real cells and scroll
// sideways with the body. Below them a stand-in scrollbar (.table-hscroll,
// rendered by ScrollFade's `after`) shows while the table is wider than its
// box; it and the table's scroller follow each other's scroll position.
// When the table ends in view nothing moves: the footer sits after the last
// row and the table's own scrollbar below it, as before. Phones (also
// turned sideways) keep the table as it was: touch scrolls sideways anyway
// and the screen has no room for a stuck footer.
//
// Where the browser has scroll-driven animations, footer and stand-in move
// with an animation on the vertical scroller's scroll timeline (#1180,
// stickyFootRange()): the browser moves them in the same frame as the rows.
// Moved by script once per frame they lagged behind a pane the browser
// scrolls on its own: the footer rode up into the rows by what the pane
// scrolled in between, with rows below it – most in a large table, whose
// frames take longer. The script then only measures
// (once per frame while something scrolls) and writes when the layout
// changed. Elsewhere it moves them as before, with the offset on the
// footer only (on the table every cell's style was recomputed per frame).
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { bottomLine, showStuckScrollbar, stickyFootOffset, stickyFootRange, stuckBarRange, type StickyRange } from "@/modules/databases/sticky-foot";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { canScrollDrive, nameTimeline, timelineElement, timelineScrollTop, unnameTimeline, writeRange } from "./sticky-timeline";

const SCROLLS = /^(auto|scroll|overlay)$/;
// The phone layout of tables (app/globals.css, the pinned column's rules).
const PHONE_TABLE = `${PHONE_MEDIA}, (pointer: coarse) and (max-height: 500px)`;
// A touch screen: no stand-in scrollbar (a finger scrolls the table itself).
const TOUCH = "(pointer: coarse)";
// A table coming into view shows about two rows below its header before the
// footer rises from the bottom edge.
const MIN_BODY = 96;

/** The nearest ancestor that really scrolls vertically, or null for the window. */
function verticalScroller(from: HTMLElement): HTMLElement | null {
  for (let el = from.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && SCROLLS.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

const matches = (query: string) => typeof window.matchMedia === "function" && window.matchMedia(query).matches;

// The custom properties of each range (app/globals.css).
const FOOT_RANGE = ["--sticky-foot-start", "--sticky-foot-end", "--sticky-foot-lift"] as const;
const BAR_RANGE = ["--sticky-bar-start", "--sticky-bar-end", "--sticky-bar-lift"] as const;

/** A ref callback for the `<table>`; it may mount later (switching views). */
export function useStickyTableFoot() {
  const [el, setTable] = useState<HTMLTableElement | null>(null);
  useSubscription(() => {
    const scroll = el?.parentElement;
    const box = scroll?.parentElement;
    if (!el || !scroll || !box) return () => {};
    const bar = () => box.querySelector<HTMLElement>(":scope > .table-hscroll");
    let frame = 0;
    let shown = 0;
    let shownBar = false;
    let shownRoom = "";
    // The element whose scroll timeline the animations follow (#1180).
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
    // The ranges of footer and stand-in for the scroll-driven animation, or
    // null (no such animation: moved by script, or not at all).
    const animate = (range: StickyRange | null, room: number, withBar: boolean) => {
      const foot = el.tFoot;
      const proxy = bar();
      if (foot) writeRange(foot, FOOT_RANGE, range);
      if (proxy) writeRange(proxy, BAR_RANGE, withBar ? stuckBarRange(range, room) : null);
    };
    const set = (y: number, barY: number, withBar: boolean, scrollDriven = false) => {
      const foot = el.tFoot;
      const proxy = bar();
      if (proxy && withBar) {
        proxy.style.setProperty("--table-hscroll-width", `${scroll.scrollWidth}px`);
        if (!scrollDriven) proxy.style.setProperty("--sticky-bar-y", `${barY}px`);
        if (Math.abs(proxy.scrollLeft - scroll.scrollLeft) >= 1) proxy.scrollLeft = scroll.scrollLeft;
      }
      if (proxy && withBar !== shownBar) {
        if (withBar) proxy.dataset.shown = "";
        else delete proxy.dataset.shown;
      }
      shownBar = withBar;
      if (!foot) return;
      // Rows focused with the keyboard scroll into view above the stuck
      // footer (scroll-margin-bottom on the rows): written on the table only
      // when it changes – it is inherited by every cell.
      const room = y < 0 ? `${Math.ceil(foot.offsetHeight + (withBar ? proxy?.offsetHeight || 0 : 0))}px` : "";
      if (room !== shownRoom) {
        shownRoom = room;
        if (room) el.style.setProperty("--sticky-foot-room", room);
        else el.style.removeProperty("--sticky-foot-room");
      }
      // Unchanged (to a quarter pixel): nothing to write.
      if (Math.abs(y - shown) < 0.25 && y < 0 === foot.hasAttribute("data-stuck")) return;
      shown = y;
      if (y < 0) {
        // On the footer, not the table: every cell would be restyled.
        if (scrollDriven) foot.style.removeProperty("--sticky-foot-y");
        else foot.style.setProperty("--sticky-foot-y", `${y}px`);
        foot.dataset.stuck = "";
      } else {
        foot.style.removeProperty("--sticky-foot-y");
        delete foot.dataset.stuck;
      }
    };
    const update = () => {
      frame = 0;
      const foot = el.tFoot;
      const headRow = el.tHead?.rows[0];
      const off = () => {
        animate(null, 0, false);
        follow(null);
        set(0, 0, false);
      };
      if (!foot || !headRow || !el.isConnected || matches(PHONE_TABLE)) return off();
      const rect = box.getBoundingClientRect();
      if (!rect.height) return off();
      const scroller = verticalScroller(box);
      let scrollerBottom: number | null = null;
      let inView = true;
      if (scroller) {
        const s = scroller.getBoundingClientRect();
        scrollerBottom = s.top + scroller.clientTop + scroller.clientHeight;
        // Not in view at all: nothing stuck (an animation stays as it is).
        inView = !(rect.top > scrollerBottom || rect.bottom < s.top);
      }
      const scrollDriven = canScrollDrive();
      if (!inView && !scrollDriven) return set(0, 0, false);
      const line = bottomLine(scrollerBottom, document.documentElement.clientHeight || window.innerHeight);
      // The header cells move (stuck header), the row box does not.
      const headBottom = (headRow.cells[0] || headRow).getBoundingClientRect().bottom;
      const proxy = bar();
      const wider = !matches(TOUCH) && showStuckScrollbar({ scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth, offset: -1 });
      // The stand-in scrollbar may be taller than the table's own (thin or
      // overlay scrollbars): the footer keeps room above it.
      const own = scroll.offsetHeight - scroll.clientHeight;
      const room = wider && proxy ? Math.max(0, proxy.offsetHeight - own) : 0;
      const footTop = foot.getBoundingClientRect().top;
      const lifted = stickyFootOffset({ boxBottom: rect.bottom, footTop, headBottom, line, room, minBody: MIN_BODY });
      // On whole pixels: the footer's rows at a fractional position leave a
      // hairline between them that the rows below show through.
      const y = lifted < 0 ? Math.min(0, Math.round(footTop + lifted) - footTop) : 0;
      const withBar = wider && !!proxy;
      if (scrollDriven) {
        const timeline = timelineElement(box, scroller);
        if (follow(timeline)) {
          // Moved (the pane began to scroll): off now, on again next frame.
          animate(null, 0, false);
          schedule();
          return;
        }
        const scrollTop = timelineScrollTop(timeline);
        animate(
          stickyFootRange({ scrollTop, boxBottom: rect.bottom, footTop, rowBottom: headRow.getBoundingClientRect().bottom, headBottom, line, room, minBody: MIN_BODY }),
          room,
          withBar,
        );
        if (!inView) return set(0, 0, false, true);
      }
      set(y, Math.min(0, y + room), withBar && showStuckScrollbar({ scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth, offset: y }), scrollDriven);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    // Rows added or removed (the next window of a large database, a filter):
    // measured at once, in the microtask after React's commit. Left to the
    // next frame (ResizeObserver, then requestAnimationFrame) that frame
    // painted the range of the shorter table: the footer, after the last
    // row, sat a whole window of rows below the pane.
    const rowsChanged = (records: MutationRecord[]) => {
      if (!records.some((r) => r.target === el || r.target.parentNode === el)) return;
      if (frame) cancelAnimationFrame(frame);
      update();
    };
    // The stand-in scrollbar and the table follow each other sideways.
    const fromBar = (e: Event) => {
      const proxy = e.target;
      if (!(proxy instanceof HTMLElement)) return;
      if (Math.abs(scroll.scrollLeft - proxy.scrollLeft) >= 1) scroll.scrollLeft = proxy.scrollLeft;
    };
    const fromTable = () => {
      const proxy = bar();
      if (proxy && shownBar && Math.abs(proxy.scrollLeft - scroll.scrollLeft) >= 1) proxy.scrollLeft = scroll.scrollLeft;
    };
    const proxy = bar();
    proxy?.addEventListener("scroll", fromBar, { passive: true });
    scroll.addEventListener("scroll", fromTable, { passive: true });
    // Every scroll on the page (captured: scroll does not bubble), so
    // nested scrollers – a frame of the split view, the docked panel's
    // neighbour, a dialog, a document – are covered.
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    document.addEventListener("transitionend", schedule, { capture: true, passive: true });
    const sizes = new ResizeObserver(schedule);
    sizes.observe(el);
    sizes.observe(scroll);
    // The table's sections and their rows (a whole subtree would also report
    // every edit inside a cell).
    const rows = new MutationObserver(rowsChanged);
    rows.observe(el, { childList: true, subtree: true });
    schedule();
    return () => {
      proxy?.removeEventListener("scroll", fromBar);
      scroll.removeEventListener("scroll", fromTable);
      document.removeEventListener("scroll", schedule, { capture: true });
      document.removeEventListener("transitionend", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      sizes.disconnect();
      rows.disconnect();
      if (frame) cancelAnimationFrame(frame);
      animate(null, 0, false);
      follow(null);
      el.style.removeProperty("--sticky-foot-room");
      if (el.tFoot) {
        el.tFoot.style.removeProperty("--sticky-foot-y");
        delete el.tFoot.dataset.stuck;
      }
    };
  }, [el]);
  return setTable;
}
