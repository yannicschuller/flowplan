"use client";
// Phones: a sideways swipe on the slim tab strip shows the neighbouring tab
// (#1082, modules/chat/sidebar-tabs.ts swipeSidebarTab) – to the left the next one,
// to the right the one before, in the person's order. Only on the strip
// (besides tapping a tab): in the list a swipe to the left closes the
// drawer as always (modules/app-shell/ui/drawer-swipe.ts), and the strip is never
// the drawer's (data-no-edge-swipe, for dragging a tab after holding it).
// Up and down (and a slanted swipe) are left alone. The list follows the
// finger a little (--sidebar-swipe-x) and the new tab slides in – neither
// with reduced motion (the system's or Settings → Animationen).
import { elementOf } from "@/modules/ui/dom-target";
import { useEffectEvent, type RefObject } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { canScrollBack, canScrollForward, type SidewaysBox } from "@/modules/app-shell/sideways-scroll";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { swipeSidebarTab, type SidebarTab } from "@/modules/chat/sidebar-tabs";

const DECIDE = 10;
const SLANT = 1.3;
// Far enough (or fast enough) to switch.
const SWITCH_PX = 56;
const SWITCH_SPEED = 0.35;

function reducedMotion() {
  const motion = document.documentElement.dataset.motion;
  return motion === "reduced" || motion === "off" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
// The touch's target and its parents up to the strip, as boxes.
function boxesUpTo(target: Element | null, stop: Element): SidewaysBox[] {
  const boxes: SidewaysBox[] = [];
  for (let el = target; el && el !== stop; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    boxes.push({ overflowX: getComputedStyle(el).overflowX, scrollLeft: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
  }
  return boxes;
}

// strip: where the swipe is listened for; list: what follows the finger.
export function useSidebarTabSwipe(
  strip: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null> | undefined,
  shown: readonly SidebarTab[],
  current: SidebarTab,
  choose: (tab: SidebarTab) => void,
) {
  // The person's order, the tab in front and the switch as they are when the finger lifts.
  const neighbour = useEffectEvent((direction: "left" | "right") => swipeSidebarTab(shown, current, direction));
  const switchTo = useEffectEvent((tab: SidebarTab) => choose(tab));
  const on = shown.length > 1;
  useSubscription(() => {
    const el = strip.current;
    if (!el || !on) return () => {};
    const panes = () => list?.current ?? null;
    const phone = window.matchMedia(PHONE_MEDIA);
    let start: { x: number; y: number; t: number; target: Element | null } | null = null;
    let claimed: { to: SidebarTab; direction: "left" | "right" } | null = null;
    let last = { x: 0, t: 0 },
      velocity = 0,
      follow = false;
    const reset = () => {
      panes()?.removeAttribute("data-swiping");
      panes()?.style.removeProperty("--sidebar-swipe-x");
    };
    const down = (e: TouchEvent) => {
      start = null;
      claimed = null;
      if (!phone.matches || e.touches.length !== 1) return;
      const target = elementOf(e.target);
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
        const to = neighbour(direction);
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
        if (follow) panes()?.setAttribute("data-swiping", "");
      }
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      if (now > last.t) velocity = (touch.clientX - last.x) / (now - last.t);
      last = { x: touch.clientX, t: now };
      // A third of the way at most, and only the way it goes.
      const pane = panes();
      if (follow && pane) {
        const shift = claimed.direction === "left" ? Math.max(dx, -pane.clientWidth / 3) : Math.min(dx, pane.clientWidth / 3);
        pane.style.setProperty("--sidebar-swipe-x", `${Math.round(claimed.direction === "left" ? Math.min(0, shift) : Math.max(0, shift))}px`);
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
      const pane = panes();
      if (pane && !reducedMotion()) {
        pane.setAttribute("data-swipe-enter", was.direction);
        window.setTimeout(() => pane.removeAttribute("data-swipe-enter"), 260);
      }
      switchTo(was.to);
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
  }, [strip, list, on]);
}
