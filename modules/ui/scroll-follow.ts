// Floating menus and popovers that move with the scrolled content in the
// same frame (#1189; the text menu #1186, the block menus #1187).
//
// The app scrolls inside containers (.main-scroll, a dialog, a database
// pane), and the browser scrolls them on its own thread: a popover placed in
// window coordinates (position: fixed, in <body> so no container clips it)
// and moved back to its anchor from a scroll listener is drawn a frame or
// more after the content – it trails behind, and one placed only once
// stays where it was. Here the popover gets one animation per container
// around its anchor on that container's scroll timeline (ScrollTimeline):
// `translate` by what the container scrolled since the popover was placed.
// The browser runs it with the scroll itself, so the popover moves with its
// anchor in the same frame. The popover's own code still places it (below
// or above, inside the visible area) and calls followScroll() right after
// each placement; the scroll listeners stay, they flip and clamp it and are
// the fallback where the browser has no scroll timelines.
//
// A container counts when it really scrolls on that axis, up to the first
// fixed element around the anchor (nothing beyond moves it). A sticky
// element between anchor and container (the outline's button) stops moving
// where it sticks: the animation's range ends there; already stuck, or
// stuck to an edge that cannot be computed (bottom, left, right), the
// container is left to the scroll listener. A container that holds the
// popover itself (a list placed inside a dialog's content) moves it anyway.
//
// A popover that follows is the frame of fixed boxes inside it (its
// `translate`), so menus and lists opened from it do not go into it
// (modules/ui/ui/layer-host.ts) but beside it, and follow what it follows: an
// anchor inside it takes its containers.

import { useLayoutEffect, useRef, type RefObject } from "react";

export type ScrollAxis = "x" | "y";
// One container and axis: its scroll offset when the anchor was measured
// and, for a sticky anchor, the offset where it stops moving.
export type ScrollTrack = { source: Element; axis: ScrollAxis; at: number; end: number };
// Taken when the anchor is measured; applied when the popover is placed.
export type ScrollSnapshot = readonly ScrollTrack[];

const SCROLLS = /^(auto|scroll|overlay)$/;
// Offsets the animation covers: far beyond any real scroll range.
export const FOLLOW_RANGE = 1_000_000;

type TimelineCtor = new (options: { source: Element; axis: ScrollAxis }) => AnimationTimeline;
const timelineCtor = (): TimelineCtor | null =>
  typeof window !== "undefined" ? ((window as unknown as { ScrollTimeline?: TimelineCtor }).ScrollTimeline ?? null) : null;
export const canFollowScroll = () => !!timelineCtor() && typeof Element !== "undefined" && typeof Element.prototype.animate === "function";

const offsetOf = (el: Element, axis: ScrollAxis) => (axis === "y" ? el.scrollTop : el.scrollLeft);

// The parts of a `translate` value (x, y), split at spaces outside
// parentheses: "-50% calc(-100% - 10px)" → ["-50%", "calc(-100% - 10px)"].
export function translateParts(value: string): [string, string] {
  if (!value || value === "none") return ["0px", "0px"];
  const parts: string[] = [];
  let depth = 0,
    start = 0;
  for (let i = 0; i <= value.length; i++) {
    const c = value[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if ((c === " " || c === undefined) && !depth) {
      if (i > start) parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  return [parts[0] ?? "0px", parts[1] ?? "0px"];
}

// The two keyframes of one track: `translate` by `at - offset` for offsets
// 0 … end (the animation's range), held at its end beyond it – added to
// the element's own `translate` (`base`, e.g. a menu centred with -50%),
// which the animation replaces.
export function followKeyframes(track: Pick<ScrollTrack, "axis" | "at" | "end">, base = "none"): [string, string] {
  const at = Math.min(track.at, track.end);
  const from = Math.round(at * 100) / 100,
    to = Math.round((at - track.end) * 100) / 100;
  if (base === "none") return track.axis === "y" ? [`0px ${from}px`, `0px ${to}px`] : [`${from}px 0px`, `${to}px 0px`];
  const [x, y] = translateParts(base);
  const plus = (part: string, n: number) => `calc(${part} + ${n}px)`;
  return track.axis === "y" ? [`${x} ${plus(y, from)}`, `${x} ${plus(y, to)}`] : [`${plus(x, from)} ${y}`, `${plus(x, to)} ${y}`];
}

// The shift that keeps [start, start + size] between min and max; a size
// larger than the room starts at min (the text menu, #1186).
export function keepInside(start: number, size: number, min: number, max: number): number {
  if (start < min || size > max - min) return min - start;
  if (start + size > max) return max - start - size;
  return 0;
}

// Whether something from top to bottom shows in the area at all (a text
// menu whose selection scrolled out of view hides, #1186).
export function inView(top: number, bottom: number, area: { top: number; bottom: number }): boolean {
  return bottom > area.top && top < area.bottom;
}

// A sticky element's offset where it stops moving with the container, or
// null: it is stuck already, or sticks to an edge this cannot compute.
export function stickyEnd(at: number, anchorTop: number, stuckLine: number): number | null {
  const ahead = anchorTop - stuckLine;
  return ahead > 0.5 ? at + ahead : null;
}

type Sticky = { el: Element; top: number | null; y: boolean; x: boolean };

/** The containers that scroll the anchor, with their offsets now. */
export function scrollSnapshot(from: Node | null | undefined): ScrollSnapshot {
  if (typeof window === "undefined" || !from) return [];
  const tracks: ScrollTrack[] = [];
  const root = document.scrollingElement || document.documentElement;
  let sticky: Sticky[] = [];
  const add = (source: Element, axis: ScrollAxis, box: { top: number }) => {
    const at = offsetOf(source, axis);
    let end = FOLLOW_RANGE;
    for (const s of sticky) {
      if (!s[axis]) continue;
      if (axis === "x" || s.top === null) return;
      const stop = stickyEnd(at, s.el.getBoundingClientRect().top, box.top + s.top);
      if (stop === null) return;
      end = Math.min(end, stop);
    }
    tracks.push({ source, axis, at, end });
  };
  for (let el = from instanceof Element ? from : from.parentElement; el && el !== root && el !== document.body; el = el.parentElement) {
    const style = getComputedStyle(el);
    // The anchor's own scrolling does not move it (its text's does).
    if (el !== from) {
      const y = SCROLLS.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1,
        x = SCROLLS.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1 && style.direction !== "rtl";
      if (x || y) {
        const r = el.getBoundingClientRect();
        const box = { top: r.top + el.clientTop };
        if (y) add(el, "y", box);
        if (x) add(el, "x", box);
        sticky = [];
      }
    }
    if (style.position === "fixed") {
      // In a popover that follows: what it follows, from now on.
      for (const t of live.get(el)?.tracks ?? []) if (t.source.isConnected) tracks.push({ ...t, at: offsetOf(t.source, t.axis) });
      return tracks;
    }
    if (style.position === "sticky") {
      const top = style.top === "auto" ? null : parseFloat(style.top);
      sticky.push({ el, top, y: top !== null || style.bottom !== "auto", x: style.left !== "auto" || style.right !== "auto" });
    }
  }
  const box = { top: 0 };
  if (root.scrollHeight > root.clientHeight + 1) add(root, "y", box);
  if (root.scrollWidth > root.clientWidth + 1 && getComputedStyle(root).direction !== "rtl") add(root, "x", box);
  return tracks;
}

/** Whether two snapshots are the same containers at the same offsets. */
export function sameSnapshot(a: ScrollSnapshot | null | undefined, b: ScrollSnapshot | null | undefined) {
  if (!a || !b) return a === b;
  return a.length === b.length && a.every((t, i) => t.source === b[i].source && t.axis === b[i].axis && t.at === b[i].at && t.end === b[i].end);
}

// `base`: the element's own `translate` (without the following).
type Live = { tracks: ScrollTrack[]; animations: Animation[]; base: string };
const live = new WeakMap<Element, Live>();

const sameTracks = (a: ScrollTrack[], b: ScrollTrack[]) =>
  a.length === b.length && a.every((t, i) => t.source === b[i].source && t.axis === b[i].axis && t.end === b[i].end);

/**
 * Keeps `el` (placed just now against its anchor) moving with the
 * containers that scroll the anchor: `snapshot` as taken when the anchor was
 * measured, or the anchor itself (measured just now). Call it after every
 * placement; nothing happens where the browser has no scroll timelines.
 */
export function followScroll(el: HTMLElement | null | undefined, snapshot: ScrollSnapshot | Node | null | undefined) {
  if (!el || !canFollowScroll()) return;
  const all = Array.isArray(snapshot) ? (snapshot as ScrollSnapshot) : scrollSnapshot(snapshot as Node | null | undefined);
  // A container around the popover itself moves it already – unless the
  // popover is fixed (and no transformed box holds it).
  let fixed: boolean | null = null;
  const tracks = all.filter((t) => t.source.isConnected && (!t.source.contains(el) || (fixed ??= getComputedStyle(el).position === "fixed")));
  if (!tracks.length) return stopFollowing(el);
  const current = live.get(el);
  if (current && sameTracks(current.tracks, tracks) && current.animations.every((a) => a.playState !== "idle")) {
    tracks.forEach((t, i) => {
      const [from, to] = followKeyframes(t, i ? "none" : current.base);
      current.animations[i].effect instanceof KeyframeEffect && current.animations[i].effect.setKeyframes([{ translate: from }, { translate: to }]);
    });
    current.tracks = tracks;
    return;
  }
  stopFollowing(el);
  // Its own translate, now that no following replaces it.
  const base = getComputedStyle(el).translate || "none";
  const Timeline = timelineCtor()!;
  const animations: Animation[] = [];
  try {
    tracks.forEach((t, i) => {
      const [from, to] = followKeyframes(t, i ? "none" : base);
      animations.push(
        el.animate([{ translate: from }, { translate: to }], {
          timeline: new Timeline({ source: t.source, axis: t.axis }),
          rangeStart: "0px",
          rangeEnd: `${t.end}px`,
          fill: "both",
          easing: "linear",
          // The first one replaces (so the browser can run it with the
          // scroll itself), the others add to it.
          composite: i ? "add" : "replace",
        } as KeyframeAnimationOptions),
      );
    });
  } catch {
    for (const a of animations) a.cancel();
    return;
  }
  live.set(el, { tracks, animations, base });
}

/** Ends the following (the popover closes, or is placed as a sheet). */
export function stopFollowing(el: Element | null | undefined) {
  const current = el && live.get(el);
  if (!current) return;
  for (const a of current.animations) a.cancel();
  live.delete(el);
}

/** Whether `el` follows scrolling (it is then the frame of fixed boxes in it). */
export const isFollowing = (el: Element | null | undefined) => !!el && live.has(el);

/**
 * What the following moves `el` by now, to measure where it was placed:
 * its `translate` as drawn (of an element without a translate of its own;
 * else worked out from the scroll offsets).
 */
export function followShift(el: Element): { x: number; y: number } {
  const current = live.get(el);
  if (!current) return { x: 0, y: 0 };
  if (current.base === "none") {
    const [x, y] = translateParts(getComputedStyle(el).translate);
    return { x: parseFloat(x) || 0, y: parseFloat(y) || 0 };
  }
  const shift = { x: 0, y: 0 };
  for (const t of current.tracks) shift[t.axis] += Math.min(t.at, t.end) - Math.min(offsetOf(t.source, t.axis), t.end);
  return shift;
}

/**
 * For a popover placed through React state: `snapshot` is taken with each
 * placement (scrollSnapshot() of the anchor) and applied once it is drawn.
 * `target`: a ref to the popover, or the element itself (one that mounts
 * later, as a Radix menu's content).
 */
export function useFollowScroll(target: RefObject<HTMLElement | null> | HTMLElement | null, snapshot: ScrollSnapshot | null | undefined) {
  const last = useRef<{ el: HTMLElement | null; snapshot: ScrollSnapshot | null | undefined }>({ el: null, snapshot: null });
  // After every render: the popover may mount after its placement.
  useLayoutEffect(() => {
    const el = target && "current" in target ? target.current : target;
    const was = last.current;
    if (was.el === el && was.snapshot === snapshot) return;
    if (was.el && was.el !== el) stopFollowing(was.el);
    last.current = { el, snapshot };
    if (snapshot) followScroll(el, snapshot);
    else stopFollowing(el);
  });
  useLayoutEffect(() => () => stopFollowing(last.current.el), []);
}
