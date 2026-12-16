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
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { bottomLine, showStuckScrollbar, stickyFootOffset } from "@/modules/databases/sticky-foot";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";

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
    const set = (y: number, barY: number, withBar: boolean) => {
      const foot = el.tFoot;
      const proxy = bar();
      if (proxy && withBar) {
        proxy.style.setProperty("--table-hscroll-width", `${scroll.scrollWidth}px`);
        proxy.style.setProperty("--sticky-bar-y", `${barY}px`);
        if (Math.abs(proxy.scrollLeft - scroll.scrollLeft) >= 1) proxy.scrollLeft = scroll.scrollLeft;
      }
      if (proxy && withBar !== shownBar) {
        if (withBar) proxy.dataset.shown = "";
        else delete proxy.dataset.shown;
      }
      shownBar = withBar;
      if (!foot) return;
      // Unchanged (to a quarter pixel): nothing to write.
      if (Math.abs(y - shown) < 0.25 && y < 0 === foot.hasAttribute("data-stuck")) return;
      shown = y;
      if (y < 0) {
        el.style.setProperty("--sticky-foot-y", `${y}px`);
        // Rows focused with the keyboard scroll into view above the stuck
        // footer (scroll-margin-bottom on the rows).
        el.style.setProperty("--sticky-foot-room", `${Math.ceil(foot.offsetHeight + (withBar ? proxy?.offsetHeight || 0 : 0))}px`);
        foot.dataset.stuck = "";
      } else {
        el.style.removeProperty("--sticky-foot-y");
        el.style.removeProperty("--sticky-foot-room");
        delete foot.dataset.stuck;
      }
    };
    const update = () => {
      frame = 0;
      const foot = el.tFoot;
      const headRow = el.tHead?.rows[0];
      if (!foot || !headRow || !el.isConnected || matches(PHONE_TABLE)) return set(0, 0, false);
      const rect = box.getBoundingClientRect();
      if (!rect.height) return set(0, 0, false);
      const scroller = verticalScroller(box);
      let scrollerBottom: number | null = null;
      if (scroller) {
        const s = scroller.getBoundingClientRect();
        scrollerBottom = s.top + scroller.clientTop + scroller.clientHeight;
        // Not in view at all: nothing to stick.
        if (rect.top > scrollerBottom || rect.bottom < s.top) return set(0, 0, false);
      }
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
      set(y, Math.min(0, y + room), wider && !!proxy && showStuckScrollbar({ scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth, offset: y }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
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
    schedule();
    return () => {
      proxy?.removeEventListener("scroll", fromBar);
      scroll.removeEventListener("scroll", fromTable);
      document.removeEventListener("scroll", schedule, { capture: true });
      document.removeEventListener("transitionend", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      sizes.disconnect();
      if (frame) cancelAnimationFrame(frame);
      el.style.removeProperty("--sticky-foot-y");
      el.style.removeProperty("--sticky-foot-room");
      if (el.tFoot) delete el.tFoot.dataset.stuck;
    };
  }, [el]);
  return setTable;
}
