"use client";
// Menus that move with the text they belong to while the document scrolls,
// in the same frame (#1186 the text menu, #1187 the block menus;
// lib/scroll-follow.ts). The menu stays `position: fixed`, placed in window
// coordinates as before, but inside two wrappers (app/globals.css):
//
//   .scroll-follow          fixed over the window, cut to the scroll
//                           container's visible height (followClip)
//     .scroll-follow-layer  moved by what the document scrolled since the
//                           menu was placed; its transform makes it the
//                           containing block of the fixed menu
//       the menu (and its flyouts)
//
// Where the browser has scroll-driven animations the layer moves with an
// animation on the scroll container's timeline (named on it through
// [data-follow-scroll]; for a menu outside the container – in a dialog's
// layer – made visible on their common ancestor through
// [data-follow-scope]), so the browser moves it while it scrolls. A scroll
// handler runs only after the browser has shown the scrolled frame: the
// menus lagged behind and jumped. Where there is no such animation (or its
// timeline is not active) a scroll handler writes the shift (`--follow-y`).
//
// Use: anchorLayer() before placing (it starts from the current scroll
// offset), placeIn() for each menu in the layer, clipLayer() with the
// placed box, releaseLayer() when the menu closes.
import { followClip, followShift, moved, toLayer, union, type Box, type Point } from "@/lib/scroll-follow";

const TIMELINE = "--follow-scroll";
let scrollDriven: boolean | null = null;
export const canScrollDrive = () =>
  (scrollDriven ??=
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("animation-timeline", TIMELINE) &&
    CSS.supports("animation-range", "0px 1px") &&
    CSS.supports("scroll-timeline", `${TIMELINE} block`) &&
    CSS.supports("timeline-scope", TIMELINE));

const SCROLLS = /^(auto|scroll|overlay)$/;
/** The nearest ancestor that really scrolls vertically (the page's root when the page scrolls), or null. */
export function scrollerOf(from: Element): HTMLElement | null {
  for (let el = from.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement)
    if (el.scrollHeight > el.clientHeight + 1 && SCROLLS.test(getComputedStyle(el).overflowY)) return el;
  const root = document.scrollingElement as HTMLElement | null;
  return root && root.scrollHeight > root.clientHeight + 1 ? root : null;
}

// Attributes set while a menu follows, counted per element (two editors can
// share a scroll container).
const counts = new Map<string, Map<Element, number>>();
function mark(el: Element, name: string) {
  const map = counts.get(name) ?? counts.set(name, new Map()).get(name)!;
  const count = map.get(el) || 0;
  if (!count) el.setAttribute(name, "");
  map.set(el, count + 1);
}
function unmark(el: Element, name: string) {
  const map = counts.get(name);
  const count = (map?.get(el) || 0) - 1;
  if (count > 0) return void map!.set(el, count);
  map?.delete(el);
  el.removeAttribute(name);
}
// The nearest element holding both.
function commonAncestor(a: Element, b: Element): Element {
  let el: Element | null = a;
  while (el && !el.contains(b)) el = el.parentElement;
  return el || document.documentElement;
}

type State = {
  scroller: HTMLElement | null;
  layer: HTMLElement;
  from: number;
  placed: Box | null;
  // The element the timeline is made visible on (a menu outside its scroll
  // container), when driven.
  scope: Element | null;
  driven: boolean;
  onScroll?: () => void;
};
const states = new WeakMap<HTMLElement, State>();
const scrollTarget = (scroller: HTMLElement) => (scroller === document.scrollingElement ? window : scroller);

// The scroll-driven animation runs (its timeline is found and active).
function animating(layer: HTMLElement) {
  const animation = layer.getAnimations?.().find((a) => (a as Partial<CSSAnimation>).animationName === "scroll-follow");
  return !!animation?.timeline && animation.timeline.currentTime !== null;
}

function byScript(state: State) {
  const scroller = state.scroller;
  if (!scroller || state.onScroll) return;
  state.onScroll = () => state.layer.style.setProperty("--follow-y", `${followShift(state.from, scroller.scrollTop)}px`);
  scrollTarget(scroller).addEventListener("scroll", state.onScroll, { passive: true });
}

/**
 * Starts the layer from the current scroll offset (when a menu opens or is
 * placed anew – not while it scrolls). `from`: what the menu belongs to (its
 * handle or button) – the menu itself may be outside the scroll container.
 */
export function anchorLayer(outer: HTMLElement, layer: HTMLElement, from: Element = outer) {
  const scroller = scrollerOf(from);
  let state = states.get(outer);
  if (state && (state.scroller !== scroller || state.layer !== layer)) {
    releaseLayer(outer);
    state = undefined;
  }
  const fresh = !state;
  if (!state) {
    state = { scroller, layer, from: 0, placed: null, scope: null, driven: false };
    states.set(outer, state);
    if (scroller && canScrollDrive()) {
      state.driven = true;
      mark(scroller, "data-follow-scroll");
      if (!scroller.contains(outer)) mark((state.scope = commonAncestor(scroller, outer)), "data-follow-scope");
      layer.setAttribute("data-driven", "");
    } else byScript(state);
  }
  state.from = scroller ? scroller.scrollTop : 0;
  state.placed = null;
  layer.style.setProperty("--follow-from", `${state.from}px`);
  layer.style.setProperty("--follow-y", "0px");
  // A timeline that is not found (another one of the same name in the
  // scope) or not active: moved by script. (A new timeline takes its scroll
  // offset at the next frame; until the first scroll the layer has no shift
  // either way.)
  if (fresh && state.driven) {
    const started = state;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (states.get(outer) !== started || !started.driven || animating(layer)) return;
        undrive(started);
        byScript(started);
        started.onScroll?.();
      }),
    );
  }
}

function undrive(state: State) {
  if (!state.driven) return;
  state.driven = false;
  if (state.scroller) unmark(state.scroller, "data-follow-scroll");
  if (state.scope) unmark(state.scope, "data-follow-scope");
  state.scope = null;
  state.layer.removeAttribute("data-driven");
}

export function releaseLayer(outer: HTMLElement) {
  const state = states.get(outer);
  if (!state) return;
  states.delete(outer);
  undrive(state);
  if (state.scroller && state.onScroll) scrollTarget(state.scroller).removeEventListener("scroll", state.onScroll);
}

const last = new WeakMap<HTMLElement, Point>();
/**
 * Writes a place (window coordinates, now) as the menu's left/top in the
 * layer: the layer has moved by what the document scrolled since
 * anchorLayer() (worked out from the scroll offset, not measured – the
 * animation's value on screen is the browser's, a scroll handler may run
 * before it is updated). In steady scrolling nothing changes.
 */
export function placeIn(outer: HTMLElement, el: HTMLElement, at: Point) {
  const state = states.get(outer);
  const own = outer.getBoundingClientRect();
  const shift = state?.scroller ? followShift(state.from, state.scroller.scrollTop) : 0;
  const p = toLayer(at, { x: own.left, y: own.top + shift });
  if (!moved(last.get(el) ?? null, p)) return;
  last.set(el, p);
  el.style.setProperty("--float-x", `${p.x}px`);
  el.style.setProperty("--float-y", `${p.y}px`);
}

/** Cuts the layer to the scroll container's visible height – never less than the boxes placed in it (window coordinates). */
export function clipLayer(outer: HTMLElement, placed: Box) {
  const state = states.get(outer);
  if (!state) return;
  state.placed = union(state.placed, placed);
  const scroller = state.scroller && state.scroller !== document.scrollingElement ? state.scroller : null;
  // In the wrapper's own coordinates (fixed over the window – or over a
  // dialog that is the containing block of fixed boxes).
  const own = outer.getBoundingClientRect();
  const local = (b: Box): Box => ({ left: b.left, right: b.right, top: b.top - own.top, bottom: b.bottom - own.top });
  let box: Box | null = null;
  if (scroller) {
    const r = scroller.getBoundingClientRect();
    const top = r.top + scroller.clientTop;
    box = local({ left: r.left, top, right: r.right, bottom: top + scroller.clientHeight });
  }
  const clip = followClip(box, local(state.placed), own.height);
  outer.style.setProperty("--follow-clip-top", `${clip.top}px`);
  outer.style.setProperty("--follow-clip-bottom", `${clip.bottom}px`);
}
