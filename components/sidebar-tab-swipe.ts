"use client";
// Phones: a sideways swipe in the sidebar's list shows the neighbouring tab
// (#1082, lib/sidebar-tabs.ts swipeSidebarTab) – to the left the next one,
// to the right the one before, in the person's order. Up and down (and a
// slanted swipe) scroll as before; what scrolls sideways itself (a wide
// tree, a table) keeps the swipe while it can still scroll that way, and
// past the last tab a swipe to the left closes the drawer as before
// (components/drawer-swipe.ts leaves the list to this while there is a
// next tab: data-tab-swipe-next). The list follows the finger a little
// (--sidebar-swipe-x) and the new tab slides in – neither with reduced
// motion (the system's or Settings → Animationen).
import { useEffect, useRef, type RefObject } from "react";
import { canScrollBack, canScrollForward, type SidewaysBox } from "@/lib/sideways-scroll";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { swipeSidebarTab, type SidebarTab } from "@/lib/sidebar-tabs";

const DECIDE = 10;
const SLANT = 1.3;
// Far enough (or fast enough) to switch.
const SWITCH_PX = 56;
const SWITCH_SPEED = 0.35;
const IGNORE = "[role=dialog], canvas, input[type=range], [data-no-edge-swipe], .sidebar-resize";

function reducedMotion() {
  const motion = document.documentElement.dataset.motion;
  return motion === "reduced" || motion === "off" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
// The touch's target and its parents up to the list, as boxes.
function boxesUpTo(target: Element | null, stop: Element): SidewaysBox[] {
  const boxes: SidewaysBox[] = [];
  for (let el = target; el && el !== stop; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    boxes.push({ overflowX: getComputedStyle(el).overflowX, scrollLeft: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
  }
  return boxes;
}

export function useSidebarTabSwipe(list: RefObject<HTMLElement | null>, shown: readonly SidebarTab[], current: SidebarTab, choose: (tab: SidebarTab) => void) {
  const state = useRef({ shown, current, choose });
  state.current = { shown, current, choose };
  const on = shown.length > 1;
  useEffect(() => {
    const el = list.current;
    if (!el || !on) return;
    const phone = window.matchMedia(PHONE_MEDIA);
    let start: { x: number; y: number; t: number; target: Element | null } | null = null;
    let claimed: { to: SidebarTab; direction: "left" | "right" } | null = null;
    let last = { x: 0, t: 0 },
      velocity = 0,
      follow = false;
    const reset = () => {
      el.removeAttribute("data-swiping");
      el.style.removeProperty("--sidebar-swipe-x");
    };
    const down = (e: TouchEvent) => {
      start = null;
      claimed = null;
      if (!phone.matches || e.touches.length !== 1) return;
      const target = e.target as Element | null;
      if (target?.closest(IGNORE)) return;
      const touch = e.touches[0];
      start = { x: touch.clientX, y: touch.clientY, t: performance.now(), target };
      last = { x: touch.clientX, t: start.t };
      velocity = 0;
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const touch = e.touches[0];
      const dx = touch.clientX - start.x,
        dy = touch.clientY - start.y;
      if (!claimed) {
        if (Math.abs(dx) < DECIDE && Math.abs(dy) < DECIDE) return;
        const direction = dx < 0 ? "left" : "right";
        const boxes = boxesUpTo(start.target, el);
        const to = swipeSidebarTab(state.current.shown, state.current.current, direction);
        if (
          Math.abs(dy) * SLANT > Math.abs(dx) ||
          !e.cancelable ||
          !to ||
          (direction === "left" ? canScrollForward(boxes) : canScrollBack(boxes))
        ) {
          start = null;
          return;
        }
        claimed = { to, direction };
        follow = !reducedMotion();
        if (follow) el.setAttribute("data-swiping", "");
      }
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      if (now > last.t) velocity = (touch.clientX - last.x) / (now - last.t);
      last = { x: touch.clientX, t: now };
      // A third of the way at most, and only the way it goes.
      if (follow) {
        const shift = claimed.direction === "left" ? Math.max(dx, -el.clientWidth / 3) : Math.min(dx, el.clientWidth / 3);
        el.style.setProperty("--sidebar-swipe-x", `${Math.round(claimed.direction === "left" ? Math.min(0, shift) : Math.max(0, shift))}px`);
      }
    };
    const up = (e: TouchEvent) => {
      const was = claimed,
        from = start;
      start = null;
      claimed = null;
      if (!was || !from) return;
      if (e.cancelable) e.preventDefault();
      reset();
      const dx = last.x - from.x;
      const far = was.direction === "left" ? dx < -SWITCH_PX || velocity < -SWITCH_SPEED : dx > SWITCH_PX || velocity > SWITCH_SPEED;
      if (!far) return;
      if (!reducedMotion()) {
        el.setAttribute("data-swipe-enter", was.direction);
        window.setTimeout(() => el.removeAttribute("data-swipe-enter"), 260);
      }
      state.current.choose(was.to);
    };
    const cancel = () => {
      start = null;
      claimed = null;
      reset();
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", up);
    el.addEventListener("touchcancel", cancel);
    return () => {
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", cancel);
      reset();
    };
  }, [list, on]);
}
