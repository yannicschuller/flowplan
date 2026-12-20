"use client";
// Touch screens: the sidebar follows the finger. A swipe from the left edge
// pulls it in over the page, a swipe to the left on the open sidebar (or the
// dimmed page beside it) pushes it out – released past a third of its width
// or with some speed, it settles open or closed, otherwise it springs back.
// Nothing navigates. On phones (there the drawer is as wide as the screen,
// #622, and the browser only scrolls it up and down, so a sideways swipe on
// it is the drawer's from the start, #621), and on tablets whose sidebar is
// collapsed (#285: there it lies over the page with a width of its own); a docked,
// visible sidebar is already there. Vertical swipes, dialogs, whiteboards
// and places that pan sideways themselves are left alone. Who owns the very
// edge – "back" in Safari, the person's choice in the iOS app – decides
// modules/app-shell/edge-swipe.ts; where back owns it, the swipe that opens starts a
// little further in, where back never begins.
import { elementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import "@/modules/app-shell/ui/drawer-swipe.css";
import { useEffectEvent } from "react";
import { canScrollBack, sidewaysBoxes } from "@/modules/app-shell/sideways-scroll";
import { OPEN_EDGE, drawerSwipeApplies, openFrom } from "@/modules/ui/edge-swipe";
import { edgeSwipePref, onEdgeSwipePref as subscribeEdgeSwipePref, reportEdgeSwipe } from "@/modules/ui/edge-swipe-pref";
import { nativeApp } from "@/modules/ui/native-app";
import { haptic } from "@/modules/ui/haptics";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { navDrawerShown } from "@/modules/app-shell/nav-drawer";

// Moved this far before deciding: sideways (drawer) or not (scroll).
const DECIDE = 10;
// Sideways only when clearly more sideways than up or down: scrolling the
// page tree by a thumb drifts sideways a little.
const SLANT = 1.3;
const IGNORE =
  "[role=dialog], canvas, .whiteboard, .wb-root, input[type=range], [data-no-edge-swipe]:not([data-no-edge-swipe=held]), .sidebar-resize";
// Kept from the drawer only once a finger has held them (a block handle,
// #1315: one per block on touch screens): a quick swipe from one opens the
// drawer, a held one drags its block.
const HELD = "[data-no-edge-swipe=held]";

export function useDrawerSwipe(
  setOpen: (open: boolean) => void,
) {
  const settleDrawer = useEffectEvent(setOpen);
  useSubscription(() => {
    const phone = window.matchMedia(PHONE_MEDIA);
    const ios =
      /iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const inApp = "FlowplanApp" in window;
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    // From where a swipe to the right opens (modules/app-shell/edge-swipe.ts; the app's
    // back swipe is on only while there is a step back, modules/settings-kit/app-back.ts).
    const from = () => {
      const host: Window & { FlowplanNavigation?: { canGoBack?: () => boolean } } = window;
      const nav = host.FlowplanNavigation;
      return openFrom({
        ios,
        inApp,
        appTakesChoice: typeof nativeApp()?.edgeSwipe === "function",
        pref: edgeSwipePref(),
        canGoBack: nav?.canGoBack?.() !== false,
        standalone,
      });
    };
    // The app learns which way the edge goes, now and on every change.
    reportEdgeSwipe();
    const unPref = subscribeEdgeSwipePref(() => reportEdgeSwipe());
    const applies = () =>
      drawerSwipeApplies({
        phone: phone.matches,
        collapsed: !!document.querySelector(".app-shell.desktop-collapsed"),
      });
    let start: { x: number; y: number; t: number; open: boolean } | null = null;
    let dragging = false;
    let width = 0;
    let last = { x: 0, t: 0 };
    let velocity = 0;
    let pointer: { id: number; target: Element | null } | null = null;
    let holdable: Element | null = null;
    let unlisten: (() => void) | null = null;
    const parts = () => ({
      sidebar: document.querySelector<HTMLElement>(".app-shell > .sidebar"),
      scrim: document.querySelector<HTMLElement>(".app-shell > .mobile-scrim"),
    });
    // The sidebar at `shown` (0 closed … 1 open), without its transition.
    const place = (shown: number) => {
      const { sidebar, scrim } = parts();
      if (!sidebar) return;
      sidebar.style.transition = "none";
      // A collapsed sidebar on a tablet is hidden until it is open.
      sidebar.style.visibility = "visible";
      sidebar.style.transform = `translateX(${(shown - 1) * 100}%)`;
      if (scrim) {
        scrim.style.display = "block";
        // Closed, the scrim waits hidden (app/globals.css).
        scrim.style.visibility = "visible";
        scrim.style.transition = "none";
        scrim.style.opacity = String(shown);
      }
    };
    // After a release the stylesheet takes over again: the inline place of
    // the drag goes, once the transition has carried the drawer there.
    let settling = 0;
    const release = () => {
      window.clearTimeout(settling);
      settling = 0;
      const { sidebar, scrim } = parts();
      for (const el of [sidebar, scrim]) el?.removeAttribute("style");
      scrim?.classList.remove("drawer-settling");
    };
    const down = (e: TouchEvent) => {
      // A drag whose end never arrived settles first instead of staying put.
      if (dragging) up();
      // A release still under way hands over to the stylesheet now, not in
      // the middle of this gesture (#687: the timer wiped the place a new
      // drag had just written, the drawer snapped back under the finger).
      if (settling) release();
      start = null;
      dragging = false;
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const target = elementOf(e.target);
      if (target?.closest(IGNORE)) return;
      holdable = target?.closest(HELD) ?? null;
      const open = navDrawerShown();
      if (!open && !applies()) return;
      if (open) {
        // Closing: on the sidebar or the dimmed page.
        if (
          !target?.closest(".app-shell > .sidebar, .app-shell > .mobile-scrim")
        )
          return;
      } else {
        if (touch.clientX < from() || touch.clientX > OPEN_EDGE) return;
        // A table (board, timeline …) scrolled to the right scrolls back.
        if (canScrollBack(sidewaysBoxes(target))) return;
      }
      width = parts().sidebar?.getBoundingClientRect().width || 300;
      start = {
        x: touch.clientX,
        y: touch.clientY,
        t: performance.now(),
        open,
      };
      last = { x: touch.clientX, t: start.t };
      velocity = 0;
      // On the touch's own target: touch events keep going to it even when
      // it leaves the document (a re-rendered block handle), and then never
      // reach the document – the drawer would stay where it was.
      unlisten?.();
      const el = e.target;
      if (!el) return;
      el.addEventListener("touchmove", move, {
        passive: false,
      });
      el.addEventListener("touchend", up);
      el.addEventListener("touchcancel", up);
      unlisten = () => {
        el.removeEventListener("touchmove", move);
        el.removeEventListener("touchend", up);
        el.removeEventListener("touchcancel", up);
        unlisten = null;
      };
    };
    const move = (e: Event) => {
      if (!(e instanceof TouchEvent)) return;
      if (!start) return;
      const touch = e.touches[0];
      const dx = touch.clientX - start.x,
        dy = touch.clientY - start.y;
      if (!dragging) {
        if (Math.abs(dx) < DECIDE && Math.abs(dy) < DECIDE) return;
        // Up or down (a slanted swipe counts as scrolling, #621), the wrong
        // way, or a move the browser already scrolls with: not the drawer.
        if (
          Math.abs(dy) * SLANT > Math.abs(dx) ||
          (start.open ? dx > 0 : dx < 0) ||
          !e.cancelable ||
          holdable?.hasAttribute("data-drag-lifted")
        ) {
          start = null;
          unlisten?.();
          return;
        }
        dragging = true;
        // Whatever took the pointer on the way down lets it go (a block
        // handle cancels its drag when it loses the capture).
        const held = pointer?.target;
        if (pointer && held?.hasPointerCapture?.(pointer.id))
          held.releasePointerCapture(pointer.id);
        window.getSelection()?.removeAllRanges();
      }
      e.stopPropagation();
      e.preventDefault();
      const now = performance.now();
      if (now > last.t) velocity = (touch.clientX - last.x) / (now - last.t);
      last = { x: touch.clientX, t: now };
      const shown = start.open
        ? 1 + Math.min(0, dx) / width
        : Math.min(1, Math.max(0, dx) / width);
      place(shown);
    };
    const up = (e?: Event) => {
      if (e && !(e instanceof TouchEvent)) return;
      if (!start) return;
      const was = start;
      start = null;
      unlisten?.();
      if (!dragging) return;
      // No tap on whatever is under the finger at the end.
      if (e?.cancelable) e.preventDefault();
      dragging = false;
      const { sidebar } = parts();
      const shown = sidebar
        ? 1 +
          new DOMMatrixReadOnly(getComputedStyle(sidebar).transform).m41 / width
        : was.open
          ? 1
          : 0;
      const next =
        Math.abs(velocity) > 0.45
          ? velocity > 0
          : shown > (was.open ? 0.66 : 0.34);
      // Let the stylesheet's transition carry it the rest of the way.
      const { scrim } = parts();
      if (sidebar) {
        sidebar.style.transition = "";
        sidebar.style.transform = next ? "translateX(0)" : "translateX(-100%)";
      }
      if (scrim) {
        // The fade is the stylesheet's (modules/app-shell/ui/drawer-swipe.css), so it
        // follows "reduce motion" (#701).
        scrim.style.removeProperty("transition");
        scrim.classList.add("drawer-settling");
        scrim.style.opacity = next ? "1" : "0";
      }
      settleDrawer(next);
      window.clearTimeout(settling);
      settling = window.setTimeout(() => {
        release();
        // Settled open or closed by the swipe: a light tick in the app
        // (#777); springing back to where it was stays quiet.
        if (next !== was.open) haptic("light");
      }, 300);
    };
    // Once the drawer has the gesture, the page underneath gets nothing more
    // of it (a block handle in the document would otherwise drag along).
    const pointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch" && e.isPrimary)
        pointer = { id: e.pointerId, target: elementOf(e.target) };
    };
    const swallow = (e: PointerEvent) => {
      if (dragging && e.pointerType === "touch") e.stopImmediatePropagation();
    };
    window.addEventListener("pointerdown", pointerDown, true);
    for (const type of ["pointermove", "pointerup", "pointercancel"] as const)
      window.addEventListener(type, swallow, true);
    document.addEventListener("touchstart", down, { passive: true });
    return () => {
      unPref();
      document.removeEventListener("touchstart", down);
      window.removeEventListener("pointerdown", pointerDown, true);
      for (const type of ["pointermove", "pointerup", "pointercancel"] as const)
        window.removeEventListener(type, swallow, true);
      unlisten?.();
      release();
    };
  }, []);
}
