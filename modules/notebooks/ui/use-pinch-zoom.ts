"use client";
// Pinch to zoom the sheets of a notebook or the pages of the PDF viewer
// (modules/shared/pinch-zoom.ts for the arithmetic): two fingers on a tablet or phone (touch events, also while
// fingers draw), a trackpad pinch (ctrl + wheel; Safari's gesture events on
// the Mac). The sheets follow the fingers smoothly – drawn scaled while the
// gesture runs, laid out at the new zoom at its end – anchored at the pinch
// midpoint; moving both fingers pans. The pen is left alone: touches while
// it writes are the palm (modules/notebooks/stylus.ts), and the Apple Pencil never starts
// a pinch.
import { useCallback, useRef, type RefObject } from "react";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import {
  anchorIndex,
  anchorScroll,
  boundedFactor,
  distance,
  fractionIn,
  midpoint,
  pinchFactor,
  pinchTranslate,
  settleZoom,
  wheelFactor,
  type XY,
  type ZoomLimits,
} from "@/modules/shared/pinch-zoom";
import { palmLikely, stylusTouch } from "@/modules/notebooks/stylus";

type Pinch = {
  kind: "touch" | "wheel" | "gesture";
  zoom: number;
  k: number;
  // The point under the fingers at the start, in the content's pixels.
  local: XY;
  origin: XY;
  scroll: XY;
  // The sheet the anchor is kept to, and where in it.
  sheet: HTMLElement | null;
  fraction: XY;
  to: XY;
  touches?: [number, number];
  distance?: number;
  wheel?: number;
};

const WHEEL_END_MS = 160;
// Touches on these do not pinch the sheets (text being typed, menus).
const OWN_GESTURES = "input, textarea, select, [contenteditable=true], .ink-ui, .ink-menu";

export function usePinchZoom({
  scroller: scrollerRef,
  content,
  sheetSelector,
  zoom,
  setZoom,
  limits,
}: {
  scroller: RefObject<HTMLElement | null>;
  content: RefObject<HTMLElement | null>;
  sheetSelector: string;
  zoom: number;
  setZoom: (zoom: number) => void;
  limits: ZoomLimits;
}) {
  const pinch = useRef<Pinch | null>(null);
  // A gesture that ended, waiting for the layout at its zoom.
  const settle = useRef<{ zoom: number; sheet: HTMLElement | null; fraction: XY; to: XY } | null>(null);
  const liveRef = useLiveRef({ zoom, limits, setZoom });
  const transformed = useRef<HTMLElement | null>(null);

  const clear = useCallback(() => {
    const el = transformed.current;
    transformed.current = null;
    if (!el) return;
    el.style.removeProperty("transform");
    el.style.removeProperty("transform-origin");
    el.style.removeProperty("will-change");
  }, []);
  // Puts the anchored point of the sheet back under the fingers.
  const anchor = useCallback(() => {
    const target = settle.current;
    settle.current = null;
    clear();
    const box = scrollerRef.current;
    if (!target?.sheet || !box || !target.sheet.isConnected) return;
    const d = anchorScroll(target.sheet.getBoundingClientRect(), target.fraction, target.to);
    box.scrollBy({ left: d.x, top: d.y, behavior: "instant" });
  }, [clear, scrollerRef]);
  // The new layout is in place: scroll it under the fingers, before paint.
  useLayoutSync(() => {
    if (settle.current && settle.current.zoom !== zoom) anchor();
  }, [zoom, anchor]);

  useSubscription(() => {
    const box = scrollerRef.current;
    if (!box) return () => {};
    const begin = (kind: Pinch["kind"], at: XY): Pinch | null => {
      const el = content.current;
      if (!el || !liveRef.current) return null;
      const rect = el.getBoundingClientRect();
      const sheets = [...el.querySelectorAll<HTMLElement>(sheetSelector)];
      const index = anchorIndex(
        sheets.map((s) => s.getBoundingClientRect()),
        at,
      );
      const sheet = index >= 0 ? sheets[index] : null;
      transformed.current = el;
      el.style.setProperty("transform-origin", "0 0");
      el.style.setProperty("will-change", "transform");
      return {
        kind,
        zoom: liveRef.current.zoom,
        k: 1,
        local: { x: at.x - rect.left, y: at.y - rect.top },
        origin: { x: rect.left, y: rect.top },
        scroll: { x: box.scrollLeft, y: box.scrollTop },
        sheet,
        fraction: sheet ? fractionIn(sheet.getBoundingClientRect(), at) : { x: 0, y: 0 },
        to: at,
      };
    };
    const update = (g: Pinch, to: XY, factor: number) => {
      const el = content.current;
      if (!el || !liveRef.current) return;
      g.k = boundedFactor(g.zoom, factor, liveRef.current.limits);
      g.to = to;
      // A scroll the browser still runs (it began before the second finger) moves the content as well.
      const origin = { x: g.origin.x - (box.scrollLeft - g.scroll.x), y: g.origin.y - (box.scrollTop - g.scroll.y) };
      const t = pinchTranslate(g.local, origin, to, g.k);
      el.style.setProperty("transform", `translate(${t.x}px, ${t.y}px) scale(${g.k})`);
    };
    const end = () => {
      const g = pinch.current;
      pinch.current = null;
      if (!g || !liveRef.current) return;
      const next = settleZoom(g.zoom * g.k, liveRef.current.limits);
      settle.current = { zoom: liveRef.current.zoom, sheet: g.sheet, fraction: g.fraction, to: g.to };
      if (next !== liveRef.current.zoom) liveRef.current.setZoom(next);
      // Only panned: the layout stays, the scroll takes over the transform.
      else anchor();
    };

    // ---- Two fingers ----
    const point = (touch: Touch): XY => ({ x: touch.clientX, y: touch.clientY });
    const find = (list: TouchList, id: number) => [...list].find((touch) => touch.identifier === id);
    // Fingers on the screen: Safari's gesture events then only get stopped.
    let touching = 0;
    const onTouchStart = (event: TouchEvent) => {
      touching = event.touches.length;
      if (pinch.current || event.touches.length !== 2) return;
      if (stylusTouch(event) || palmLikely({ pointerType: "touch" })) return;
      if ([...event.touches].some((touch) => touch.target instanceof Element && touch.target.closest(OWN_GESTURES))) return;
      const [a, b] = [...event.touches];
      const g = begin("touch", midpoint(point(a), point(b)));
      if (!g) return;
      g.touches = [a.identifier, b.identifier];
      g.distance = distance(point(a), point(b));
      pinch.current = g;
      if (event.cancelable) event.preventDefault();
    };
    const onTouchMove = (event: TouchEvent) => {
      const g = pinch.current;
      if (g?.kind !== "touch" || !g.touches) return;
      if (event.cancelable) event.preventDefault();
      const a = find(event.touches, g.touches[0]);
      const b = find(event.touches, g.touches[1]);
      if (!a || !b) return end();
      update(g, midpoint(point(a), point(b)), pinchFactor(g.distance!, distance(point(a), point(b))));
    };
    const onTouchEnd = (event: TouchEvent) => {
      touching = event.touches.length;
      const g = pinch.current;
      if (g?.kind !== "touch" || !g.touches) return;
      if (!find(event.touches, g.touches[0]) || !find(event.touches, g.touches[1])) end();
    };

    // ---- Trackpad: ctrl + wheel (Chrome, Edge, Firefox) ----
    let wheelTimer: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || (pinch.current && pinch.current.kind !== "wheel")) return;
      event.preventDefault();
      const at = { x: event.clientX, y: event.clientY };
      const g = pinch.current ?? (pinch.current = begin("wheel", at));
      if (!g || !liveRef.current) return;
      g.wheel = (g.wheel ?? 1) * wheelFactor(event.deltaY, event.deltaMode);
      // The product stays within the limits: zooming back starts at once.
      g.wheel = boundedFactor(g.zoom, g.wheel, liveRef.current.limits);
      update(g, at, g.wheel);
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(end, WHEEL_END_MS);
    };

    // ---- Safari: gesture events (trackpad on the Mac; on iOS the page itself
    // would zoom – the touches above do the work there). `scale` counts from
    // the start of the gesture. ----
    const onGestureStart = (event: Event & { clientX?: number; clientY?: number }) => {
      event.preventDefault();
      if (pinch.current || touching) return;
      if (event.clientX === undefined || event.clientY === undefined) return;
      pinch.current = begin("gesture", { x: event.clientX, y: event.clientY });
    };
    const onGestureChange = (event: Event & { scale?: number }) => {
      event.preventDefault();
      const g = pinch.current;
      if (g?.kind === "gesture") update(g, g.to, event.scale || 1);
    };
    const onGestureEnd = (event: Event) => {
      event.preventDefault();
      if (pinch.current?.kind === "gesture") end();
    };

    const active = { passive: false } as const;
    box.addEventListener("touchstart", onTouchStart, active);
    box.addEventListener("touchmove", onTouchMove, active);
    box.addEventListener("touchend", onTouchEnd);
    box.addEventListener("touchcancel", onTouchEnd);
    box.addEventListener("wheel", onWheel, active);
    box.addEventListener("gesturestart", onGestureStart, active);
    box.addEventListener("gesturechange", onGestureChange, active);
    box.addEventListener("gestureend", onGestureEnd, active);
    return () => {
      clearTimeout(wheelTimer);
      box.removeEventListener("touchstart", onTouchStart);
      box.removeEventListener("touchmove", onTouchMove);
      box.removeEventListener("touchend", onTouchEnd);
      box.removeEventListener("touchcancel", onTouchEnd);
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("gesturestart", onGestureStart);
      box.removeEventListener("gesturechange", onGestureChange);
      box.removeEventListener("gestureend", onGestureEnd);
      pinch.current = null;
      settle.current = null;
      clear();
    };
  }, [anchor, clear, content, liveRef, scrollerRef, sheetSelector]);
}
