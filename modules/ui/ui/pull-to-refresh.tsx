"use client";
// Pull to refresh in lists on phones (#1354, mobile track): the inbox, My
// tasks and a database opened as its page. Rendered at the top of the list;
// it listens on the pane the list scrolls in. A finger that pulls down while
// the pane is at its top brings a round indicator down with it (a rubber
// band, modules/ui/pull-refresh.ts); let go far enough, the list loads again
// (`onRefresh`) while the indicator spins, and a light tick says it took.
// Only on touch phones, only at the scroll top; with reduced motion the
// indicator does not follow the finger, it just shows where it waits.
// Positions go through CSS custom properties (strict CSP, app/mobile-ux.css).
import { ArrowClockwise } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { scrollPane } from "@/modules/ui/ui/keyboard-area";
import { haptic } from "@/modules/ui/haptics";
import { prefersReducedMotion } from "@/modules/ui/motion";
import { TOUCH_PHONE_MEDIA } from "@/modules/ui/phone-media";
import { PULL_HOLD, pullArmed, pullDistance, startsPull } from "@/modules/ui/pull-refresh";

// What keeps its own vertical gestures: fields, editors, sheets and dialogs
// over the list, and anything marked data-no-pull.
const OWN_GESTURES = 'input, textarea, select, [contenteditable="true"], [role="dialog"], .menu-sheet, [data-no-pull], [data-sheet-drag]';
// The least time the indicator spins, so a quick answer still shows.
const MIN_SPIN_MS = 450;

export function PullToRefresh({ onRefresh, enabled = true }: { onRefresh: () => Promise<unknown> | void; enabled?: boolean }) {
  const t = useT();
  const indicator = useRef<HTMLDivElement>(null);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const el = indicator.current;
    if (!el || !enabled) return;
    const media = window.matchMedia(TOUCH_PHONE_MEDIA);
    const pane: HTMLElement | Document = scrollPane(el) ?? document;
    const top = () => (pane instanceof Document ? (document.scrollingElement?.scrollTop ?? 0) : pane.scrollTop);
    let start: { x: number; y: number; id: number } | null = null;
    let pulling = false;
    let distance = 0;
    let busy = false;
    const show = (way: number) => {
      distance = way;
      el.style.setProperty("--pull", `${way}px`);
      el.style.setProperty("--pull-turn", `${way * 3}deg`);
      el.toggleAttribute("data-pulling", way > 0);
      const armed = pullArmed(way);
      if (armed !== el.hasAttribute("data-armed")) {
        el.toggleAttribute("data-armed", armed);
        if (armed) haptic("light");
      }
    };
    const reset = () => {
      start = null;
      pulling = false;
      el.removeAttribute("data-dragging");
      show(0);
    };
    const down = (e: TouchEvent) => {
      if (busy || e.touches.length !== 1 || !media.matches) return reset();
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest(OWN_GESTURES) || top() > 0) return reset();
      const touch = e.touches[0];
      start = { x: touch.clientX, y: touch.clientY, id: touch.identifier };
      pulling = false;
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const touch = [...e.touches].find((one) => one.identifier === start!.id);
      if (!touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (!pulling) {
        if (dy < 0 || top() > 0) return reset();
        if (!startsPull(dx, dy, top())) return;
        pulling = true;
        el.setAttribute("data-dragging", "");
        el.toggleAttribute("data-reduced", prefersReducedMotion());
      }
      // The pane does not bounce or scroll meanwhile.
      if (e.cancelable) e.preventDefault();
      show(pullDistance(dy));
    };
    const up = () => {
      if (!start) return;
      const armed = pulling && pullArmed(distance);
      start = null;
      pulling = false;
      el.removeAttribute("data-dragging");
      if (!armed) return show(0);
      busy = true;
      setRefreshing(true);
      show(PULL_HOLD);
      el.setAttribute("data-refreshing", "");
      const begun = Date.now();
      void Promise.resolve()
        .then(() => refresh.current())
        .catch(() => {})
        .then(() => new Promise((done) => setTimeout(done, Math.max(0, MIN_SPIN_MS - (Date.now() - begun)))))
        .then(() => {
          busy = false;
          el.removeAttribute("data-refreshing");
          el.removeAttribute("data-armed");
          setRefreshing(false);
          show(0);
        });
    };
    const target: HTMLElement | Document = pane;
    target.addEventListener("touchstart", down as EventListener, { passive: true });
    target.addEventListener("touchmove", move as EventListener, { passive: false });
    target.addEventListener("touchend", up as EventListener, { passive: true });
    target.addEventListener("touchcancel", reset as EventListener, { passive: true });
    return () => {
      target.removeEventListener("touchstart", down as EventListener);
      target.removeEventListener("touchmove", move as EventListener);
      target.removeEventListener("touchend", up as EventListener);
      target.removeEventListener("touchcancel", reset as EventListener);
    };
  }, [enabled]);

  return (
    <div className="pull-refresh" ref={indicator} aria-hidden={!refreshing} data-no-pull>
      <span className="pull-refresh-ring">
        <ArrowClockwise size={18} weight="bold" aria-hidden />
      </span>
      {refreshing && (
        <span className="sr-only" role="status">
          {t("Wird aktualisiert …", "Refreshing …")}
        </span>
      )}
    </div>
  );
}
