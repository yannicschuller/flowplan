// Dragging with pointer events instead of the browser's drag and drop
// (#100): during a native drag the browser owns the cursor (Safari shows the
// arrow instead of the closed hand) and touch screens cannot start one. Used
// for every database drag: table, list and feed rows, board and gallery
// cards, board columns, table columns, view tabs, sprint and calendar
// entries, and the sidebar's pages by their handle (#637). Files dragged in
// from the desktop stay with the browser.
//
// A press becomes a drag once the pointer has moved a few pixels, so clicks
// still open records; by touch once a finger has rested on the handle for a
// moment (LONG_PRESS_MS), so swipes keep scrolling the table (#98) and a
// handle brushed while scrolling moves nothing (#166). The handles with
// drag code of their own (the editor's block handles, the home widgets) wait the same way through touchHold below. While it
// runs, the cursor is the closed hand everywhere (html.pointer-dragging), a
// light copy of the dragged element follows the pointer, the container and
// the window scroll near their edges, and Escape puts everything back. The
// caller hit-tests the element under the pointer and shows its own drop
// hints; the arithmetic is in modules/ui/pointer-drag.ts.
//
// The pointer is sampled on every event, but the work that measures the
// layout – the hit test, the caller's onMove (which marks its drop target)
// and the copy's transform – runs at most once per animation frame (#777):
// on a phone the events come faster than frames, and every hit test forces
// the layout the previous move's hint dirtied. The release flushes a frame
// still waiting, so the caller has seen the last position before onDrop.
import { nodeOf } from "@/modules/ui/dom-target";
import { useCallback, useRef } from "react";
import { useSubscription } from "./effects";
import { holdAppEdge } from "@/modules/ui/native-app";
import { haptic } from "@/modules/ui/haptics";
import {
  autoScrollStep,
  LONG_PRESS_MS,
  MOUSE_THRESHOLD,
  pastThreshold,
  SCROLL_EDGE,
  stepWithinTargets,
  TOUCH_SLOP,
  TOUCH_THRESHOLD,
  towards,
  type Rect,
} from "@/modules/ui/pointer-drag";

// A record dragged from a database onto a database in the sidebar moves
// there (with Alt held, a copy): modules/screens/ui/database-view.tsx sends these,
// modules/app-shell/ui/workspace-app.tsx highlights the page and moves the record.
export const RECORD_OVER_EVENT = "flowplan:record-over";
export const RECORD_DROP_EVENT = "flowplan:record-drop";
export type RecordOverDetail = { targetPageId: string | null };
export type RecordDropDetail = {
  pageId: string;
  rowId: string;
  targetPageId: string;
  copy: boolean;
};

export type DragPoint = {
  x: number;
  y: number;
  /** The element under the pointer (the preview lets it through). */
  target: Element | null;
  altKey: boolean;
  pointerType: string;
};

export type PointerDragOptions = {
  /** Mouse and pen: pixels before the drag starts. */
  threshold?: number;
  /**
   * Touch: "hold" waits for a long press (a swipe over the handle scrolls),
   * "none" leaves touches alone.
   */
  touch?: "hold" | "none";
  /** The element whose copy follows the pointer; none without. */
  preview?: HTMLElement | null;
  /** Marked with data-drag-source while dragged (faded by CSS). */
  source?: HTMLElement | null;
  /**
   * Adds to the preview's copy what belongs to the dragged thing but sits
   * outside the copied element (a card's timer button, #1039).
   */
  decorate?: (face: HTMLElement) => void;
  /**
   * Kept for older callers: every drag now hears of moves (and moves its
   * preview) at most once per animation frame, with the latest point
   * (#637, #777). The drop gets the release point.
   */
  perFrame?: boolean;
  /**
   * How far beyond a scrolling box the pointer still scrolls it (default
   * SCROLL_EDGE). The sidebar's page list takes Infinity: on a phone the
   * finger rests on the bar below it to scroll it on.
   */
  scrollReach?: number;
  /**
   * The elements the drag can land on, in their order. A box that scrolls
   * them does not scroll past them: once the last (or first) is in view, a
   * whole edge zone inside, its edge stops – what follows them (the
   * sidebar's "Mehr" and "Erste Schritte" below the page tree) cannot push
   * every target out of a short list (with the sidebar's tabs, #1082, the
   * page list is the part below the navigation and the tab row).
   */
  scrollTargets?: () => ArrayLike<Element> | null | undefined;
  /** Return false to refuse the drag after all. */
  onStart?: (point: DragPoint) => boolean | void;
  onMove?: (point: DragPoint) => void;
  onDrop: (point: DragPoint) => void;
  onCancel?: () => void;
};

type Press = {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
  button: number;
  altKey: boolean;
  currentTarget: EventTarget | null;
};

/**
 * A finger has held a handle long enough: the handle (and `lifted`, the
 * thing it moves) lift a little and the phone ticks – through the app's
 * haptics in the iPhone/Android app, else a vibration on touch phones
 * (modules/ui/haptics.ts). Returns the function that sets them down again.
 */
export function liftFeedback(...lifted: (HTMLElement | null | undefined)[]) {
  const marked = lifted.filter((el): el is HTMLElement => !!el);
  for (const el of marked) el.setAttribute("data-drag-lifted", "");
  haptic("light");
  // Something kept from the edge swipes (a block handle at the screen's
  // left edge, #1315): the iOS app's back swipe leaves this finger alone
  // until it lets go (modules/ui/native-app.ts holdAppEdge).
  const edge = marked.some((el) => el.closest("[data-no-edge-swipe]"));
  if (edge) holdAppEdge(true);
  return () => {
    for (const el of marked) el.removeAttribute("data-drag-lifted");
    if (edge) holdAppEdge(false);
  };
}

// More than one drag may want the cursor (a timeline bar and its page).
let cursorHolds = 0;
/** The closed hand everywhere while something is dragged. */
export function dragCursor(on: boolean) {
  cursorHolds = Math.max(0, cursorHolds + (on ? 1 : -1));
  document.documentElement.classList.toggle("pointer-dragging", cursorHolds > 0);
}

// The click the browser sends after a drag ends (to the handle, the card or
// whatever is under the pointer) is not a click. When the browser sends
// none (the press and the release on different elements), the next press
// starts a gesture of its own: its click is a click, however soon it comes.
function swallowClick() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    done();
  };
  const done = () => {
    window.removeEventListener("click", swallow, true);
    window.removeEventListener("pointerdown", done, true);
    window.clearTimeout(timer);
  };
  window.addEventListener("click", swallow, true);
  window.addEventListener("pointerdown", done, true);
  const timer = window.setTimeout(done, 400);
}

function scrollable(el: Element, axis: "x" | "y") {
  const style = getComputedStyle(el);
  const overflow = axis === "x" ? style.overflowX : style.overflowY;
  return (
    /(auto|scroll)/.test(overflow) &&
    (axis === "x" ? el.scrollWidth > el.clientWidth + 1 : el.scrollHeight > el.clientHeight + 1)
  );
}
type ScrollBoxes = { x: Element[]; y: Element[] };
// The boxes that scroll near their edges, per axis: the ancestors of the
// dragged element that scroll that way, innermost first, then the page.
function scrollers(from: Element | null) {
  const list: ScrollBoxes = { x: [], y: [] };
  for (let el = from?.parentElement; el && el !== document.body; el = el.parentElement)
    for (const axis of ["x", "y"] as const) if (scrollable(el, axis)) list[axis].push(el);
  const page = document.scrollingElement;
  if (page) {
    const style = getComputedStyle(page);
    if (!list.x.includes(page) && style.overflowX !== "hidden" && page.scrollWidth > page.clientWidth + 1)
      list.x.push(page);
    if (!list.y.includes(page) && style.overflowY !== "hidden" && page.scrollHeight > page.clientHeight + 1)
      list.y.push(page);
  }
  return list;
}
const viewport = (): Rect => ({
  left: 0,
  top: 0,
  right: window.innerWidth,
  bottom: window.innerHeight,
});
function boxOf(el: Element): Rect {
  if (el === document.scrollingElement) return viewport();
  const r = el.getBoundingClientRect(),
    v = viewport();
  return {
    left: Math.max(r.left, v.left),
    top: Math.max(r.top, v.top),
    right: Math.min(r.right, v.right),
    bottom: Math.min(r.bottom, v.bottom),
  };
}

// The copy that follows the pointer. A table row (or cell) cannot stand on
// its own, so it gets a table of its own with the same columns; the copy is
// cut to the part of the element that is visible in its sideways scroller.
const KEPT_STYLES = [
  "display",
  "flex-direction",
  "align-items",
  "justify-content",
  "gap",
  "padding",
  "font",
  "color",
  "background-color",
  "border",
  "border-radius",
  "text-align",
  "white-space",
] as const;
// What would make the copy one of the things it shows to queries: ids, the
// sidebar's page rows and drop targets.
const STRIPPED = [
  "id",
  "data-drag-source",
  "data-drag-pressing",
  "data-drag-lifted",
  "data-page-id",
  "data-tree-id",
  "data-prefetch-page",
  "data-record-drop-page",
] as const;
function faceOf(el: HTMLElement) {
  const strip = (node: HTMLElement) => {
    for (const name of STRIPPED) {
      node.removeAttribute(name);
      node.querySelectorAll(`[${name}]`).forEach((n) => n.removeAttribute(name));
    }
    node.querySelectorAll("input, button, select, textarea, a").forEach((n) => n.setAttribute("tabindex", "-1"));
    return node;
  };
  const clone = el.cloneNode(true);
  if (!(clone instanceof HTMLElement)) throw new Error("Expected an HTML drag target");
  if (el instanceof HTMLTableRowElement) {
    const table = el.closest("table");
    const copy = document.createElement("table");
    copy.className = table?.className || "";
    copy.style.width = `${table?.getBoundingClientRect().width || el.getBoundingClientRect().width}px`;
    copy.style.margin = "0";
    const columns = table?.querySelector(":scope > colgroup");
    if (columns) copy.appendChild(columns.cloneNode(true));
    const body = document.createElement("tbody");
    body.appendChild(strip(clone));
    copy.appendChild(body);
    return copy;
  }
  const face = strip(clone);
  // Out of its place the copy loses the styles of its ancestors' rules.
  const style = getComputedStyle(el);
  for (const name of KEPT_STYLES) face.style.setProperty(name, style.getPropertyValue(name));
  if (el instanceof HTMLTableCellElement) face.style.display = "block";
  face.style.margin = "0";
  face.style.boxSizing = "border-box";
  return face;
}
function makePreview(el: HTMLElement, x: number, y: number, decorate?: (face: HTMLElement) => void) {
  const rect = el.getBoundingClientRect();
  const clip = { left: rect.left, right: rect.right };
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).overflowX === "visible") continue;
    const box = p.getBoundingClientRect();
    clip.left = Math.max(clip.left, box.left);
    clip.right = Math.min(clip.right, box.right);
  }
  clip.left = Math.max(clip.left, 0);
  clip.right = Math.min(clip.right, window.innerWidth);
  if (clip.right - clip.left < 40) {
    clip.left = rect.left;
    clip.right = rect.right;
  }
  const preview = document.createElement("div");
  preview.className = "pointer-drag-preview";
  preview.setAttribute("aria-hidden", "true");
  preview.setAttribute("inert", "");
  const height = Math.min(rect.height, window.innerHeight * 0.5);
  preview.style.width = `${clip.right - clip.left}px`;
  preview.style.height = `${height}px`;
  const lift = document.createElement("div");
  lift.className = "pointer-drag-lift";
  const face = faceOf(el);
  face.classList.add("pointer-drag-face");
  // The lift takes the element's rounding (a card's, none for a row).
  const radius = getComputedStyle(el).borderRadius;
  if (radius && radius !== "0px") lift.style.borderRadius = radius;
  face.style.position = "absolute";
  face.style.left = `${rect.left - clip.left}px`;
  face.style.top = "0";
  face.style.width = `${rect.width}px`;
  if (!(el instanceof HTMLTableRowElement)) face.style.height = `${rect.height}px`;
  decorate?.(face);
  lift.appendChild(face);
  preview.appendChild(lift);
  document.body.appendChild(preview);
  const origin = { left: clip.left, top: rect.top };
  const place = (px: number, py: number) => {
    preview.style.transform = `translate3d(${origin.left + px - x}px, ${origin.top + py - y}px, 0)`;
  };
  place(x, y);
  return { place, remove: () => preview.remove() };
}

/**
 * Work coalesced to one run per animation frame (#777): `request` asks for
 * a run in the next frame (more requests before it change nothing), `flush`
 * runs a requested one at once (the release, so the last position counts),
 * `cancel` drops it. `schedule`/`unschedule` default to the window's
 * animation frames; tests pass their own.
 */
export function frameBatch(
  run: () => void,
  schedule: (callback: () => void) => number = (callback) => requestAnimationFrame(callback),
  unschedule: (id: number) => void = (id) => cancelAnimationFrame(id),
) {
  let id = 0;
  const fire = () => {
    id = 0;
    run();
  };
  return {
    request() {
      if (!id) id = schedule(fire);
    },
    flush() {
      if (!id) return;
      unschedule(id);
      fire();
    },
    cancel() {
      if (id) unschedule(id);
      id = 0;
    },
    get pending() {
      return id !== 0;
    },
  };
}

/**
 * Starts watching a press (call from onPointerDown). Returns a function that
 * stops it quietly (unmount), or null when the press is not one to drag.
 */
export function startPointerDrag(
  event: Press,
  options: PointerDragOptions,
): (() => void) | null {
  const touch = event.pointerType === "touch";
  const mode = touch ? options.touch ?? "hold" : "move";
  if (mode === "none") return null;
  if (event.pointerType === "mouse" && event.button !== 0) return null;
  const handle = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const pointerId = event.pointerId,
    x0 = event.clientX,
    y0 = event.clientY;
  const threshold = touch ? TOUCH_THRESHOLD : (options.threshold ?? MOUSE_THRESHOLD);
  let state: "pending" | "active" | "done" = "pending";
  let point: DragPoint = {
    x: x0,
    y: y0,
    target: null,
    altKey: event.altKey,
    pointerType: event.pointerType,
  };
  let preview: Awaited<ReturnType<typeof makePreview>> | null = null;
  let frame = 0;
  const reach = options.scrollReach ?? SCROLL_EDGE;
  let boxes: ScrollBoxes = { x: [], y: [] };
  let timer = 0;
  let roamed = false;
  let lowered: (() => void) | null = null;

  const hit = () => {
    point = { ...point, target: document.elementFromPoint(point.x, point.y) };
    return point;
  };
  const cleanup = () => {
    state = "done";
    window.clearTimeout(timer);
    cancelAnimationFrame(frame);
    moves.cancel();
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancelled, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("touchmove", touchMove, true);
    window.removeEventListener("contextmenu", menu, true);
    window.removeEventListener("dragstart", nativeDrag, true);
    window.removeEventListener("blur", blur);
    window.removeEventListener("scroll", scrolled, true);
    handle?.removeAttribute("data-drag-pressing");
    lowered?.();
    lowered = null;
    options.source?.removeAttribute("data-drag-source");
    preview?.remove();
    preview = null;
  };
  // Once per frame: the copy goes where the pointer is and the caller hears
  // of it – unless nothing changed since the last frame (the same point and
  // no scrolling under it).
  let shown = { x: x0, y: y0, altKey: event.altKey };
  let scrolledSince = false;
  const report = () => {
    if (state !== "active") return;
    if (!scrolledSince && point.x === shown.x && point.y === shown.y && point.altKey === shown.altKey) return;
    scrolledSince = false;
    shown = { x: point.x, y: point.y, altKey: point.altKey };
    preview?.place(point.x, point.y);
    options.onMove?.(hit());
  };
  const moves = frameBatch(report);
  const moved = (scrolling = false) => {
    if (scrolling) scrolledSince = true;
    moves.request();
  };
  const stop = () => {
    const was = state;
    cleanup();
    if (was === "active") dragCursor(false);
  };
  // The step cut at the drop targets inside `el` (options.scrollTargets):
  // the first and last of them that are laid out, measured against the part
  // of the box nothing sticks over (its scroll-padding: the sidebar's filter
  // field).
  const withinTargets = (el: Element, axis: "x" | "y", step: number) => {
    const all = options.scrollTargets?.();
    if (!all?.length || el === document.scrollingElement) return step;
    const rects: DOMRect[] = [];
    for (const target of Array.from(all)) {
      if (!el.contains(target)) continue;
      const r = target.getBoundingClientRect();
      if (r.width || r.height) rects.push(r);
    }
    if (!rects.length) return step;
    const box = boxOf(el),
      style = getComputedStyle(el),
      pad = (value: string) => parseFloat(value) || 0;
    const [from, to, first, last] =
      axis === "x"
        ? [box.left + pad(style.scrollPaddingLeft), box.right - pad(style.scrollPaddingRight), Math.min(...rects.map((r) => r.left)), Math.max(...rects.map((r) => r.right))]
        : [box.top + pad(style.scrollPaddingTop), box.bottom - pad(style.scrollPaddingBottom), Math.min(...rects.map((r) => r.top)), Math.max(...rects.map((r) => r.bottom))];
    return stepWithinTargets(step, from, to, first, last);
  };
  // Near an edge the innermost box that can still scroll that way scrolls.
  const autoScroll = () => {
    frame = 0;
    if (state !== "active") return;
    // Not before the pointer has moved: a record lifted near an edge (by a
    // long press) stays where it is until the finger goes somewhere.
    if (!roamed) {
      frame = requestAnimationFrame(autoScroll);
      return;
    }
    let scrolledNow = false;
    for (const axis of ["x", "y"] as const) {
      // The innermost box the pointer is over (or just beyond the edge of)
      // scrolls; once it is at its end, the page behind does not take over.
      const el = boxes[axis].find((candidate) => {
        if (candidate === document.scrollingElement) return true;
        const box = boxOf(candidate);
        return !(
          point.x < box.left - reach ||
          point.x > box.right + reach ||
          point.y < box.top - reach ||
          point.y > box.bottom + reach
        );
      });
      if (!el) continue;
      let step = autoScrollStep(boxOf(el), point.x, point.y)[axis];
      // Only towards where the pointer went: a drag that starts near the
      // top does not scroll up while it moves sideways.
      if (!step || !towards(step, axis === "x" ? point.x - x0 : point.y - y0)) continue;
      step = withinTargets(el, axis, step);
      if (!step) continue;
      const key = axis === "x" ? "scrollLeft" : "scrollTop";
      const before = el[key];
      el[key] = before + step;
      if (el[key] !== before) scrolledNow = true;
    }
    if (scrolledNow) moved(true);
    frame = requestAnimationFrame(autoScroll);
  };
  const activate = () => {
    if (state !== "pending") return;
    if (options.onStart?.(hit()) === false) return stop();
    state = "active";
    handle?.removeAttribute("data-drag-pressing");
    dragCursor(true);
    window.getSelection()?.removeAllRanges();
    if (options.preview) preview = makePreview(options.preview, x0, y0, options.decorate);
    options.source?.setAttribute("data-drag-source", "");
    preview?.place(point.x, point.y);
    if (touch && mode === "hold") lowered = liftFeedback(handle);
    boxes = scrollers(options.preview || options.source || handle);
    frame = requestAnimationFrame(autoScroll);
    shown = { x: point.x, y: point.y, altKey: point.altKey };
    options.onMove?.(hit());
  };
  const active = () => state === "active";
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    point = { ...point, x: ev.clientX, y: ev.clientY, altKey: ev.altKey };
    if (state === "pending") {
      const far = pastThreshold(ev.clientX - x0, ev.clientY - y0, mode === "hold" ? TOUCH_SLOP : threshold);
      // A finger that moves before the hold is over scrolls.
      if (mode === "hold") {
        if (far) stop();
        return;
      }
      if (!far) return;
      activate();
      // onStart may have refused it.
      if (!active()) return;
    }
    if (ev.cancelable) ev.preventDefault();
    if (!roamed) roamed = pastThreshold(point.x - x0, point.y - y0, TOUCH_SLOP * 2);
    moved();
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (state !== "active") return stop();
    point = { ...point, x: ev.clientX, y: ev.clientY, altKey: ev.altKey };
    // A frame still waiting runs now: the caller's hint follows the last
    // position before the drop is committed.
    moves.flush();
    hit();
    // The caller may look up what lies under the pointer once more: notices
    // over it stay out of the way until it has (html.pointer-dragging).
    dragCursor(true);
    stop();
    swallowClick();
    try {
      options.onDrop(point);
    } finally {
      dragCursor(false);
    }
  };
  const cancel = () => {
    if (state !== "active") return stop();
    stop();
    swallowClick();
    options.onCancel?.();
  };
  const cancelled = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) cancel();
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") {
      if (state === "active") point = { ...point, altKey: ev.altKey };
      return;
    }
    if (state === "active") {
      ev.preventDefault();
      ev.stopPropagation();
    }
    cancel();
  };
  // While a finger drags, it does not scroll the page.
  const touchMove = (ev: TouchEvent) => {
    if (state === "active" && ev.cancelable) ev.preventDefault();
  };
  // A held finger brings up no context menu.
  const menu = (ev: Event) => {
    if (touch || state === "active") ev.preventDefault();
  };
  // Images and links in a card would start the browser's own drag.
  const nativeDrag = (ev: DragEvent) => {
    const from = nodeOf(ev.target);
    if (from && (options.source?.contains(from) || handle?.contains(from))) ev.preventDefault();
  };
  const blur = () => cancel();
  const scrolled = () => {
    if (state === "active") moved(true);
  };

  window.addEventListener("pointermove", move, { capture: true, passive: false });
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancelled, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("touchmove", touchMove, { capture: true, passive: false });
  window.addEventListener("contextmenu", menu, true);
  window.addEventListener("dragstart", nativeDrag, true);
  window.addEventListener("blur", blur);
  window.addEventListener("scroll", scrolled, { capture: true, passive: true });
  if (mode === "hold") {
    handle?.setAttribute("data-drag-pressing", "");
    timer = window.setTimeout(activate, LONG_PRESS_MS);
  }
  return stop;
}

/**
 * For handles with drag code of their own (pointer capture on the handle):
 * by touch, `begin` runs only once the finger has rested on the handle for
 * LONG_PRESS_MS without wandering further than TOUCH_SLOP – a finger that
 * moves earlier scrolls (the handle has `touch-action: manipulation`) and
 * lifts nothing, one that lets go was a tap. Once lifted, the finger no
 * longer scrolls the page and brings up no context menu. Mouse and pen
 * begin at once. Read what `begin` needs from the event before calling:
 * React empties `currentTarget` after the handler.
 *
 * Returns a function that stops waiting (unmount).
 */
export function touchHold(
  event: { pointerType: string; pointerId: number; clientX: number; clientY: number; currentTarget: EventTarget | null },
  begin: () => void,
  options: { lift?: HTMLElement | null } = {},
): () => void {
  if (event.pointerType === "mouse") {
    begin();
    return () => {};
  }
  // A pen moves at once; on iPad the Pencil also sends touch events, which
  // must not scroll the page under it.
  const pen = event.pointerType !== "touch";
  const handle = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const pointerId = event.pointerId,
    x0 = event.clientX,
    y0 = event.clientY;
  let state: "pending" | "active" | "done" = "pending";
  let lowered: (() => void) | null = null;
  const stop = () => {
    state = "done";
    window.clearTimeout(timer);
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", end, true);
    window.removeEventListener("pointercancel", end, true);
    window.removeEventListener("touchmove", touchMove, true);
    window.removeEventListener("contextmenu", menu, true);
    window.removeEventListener("blur", stop);
    handle?.removeAttribute("data-drag-pressing");
    lowered?.();
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId || state !== "pending") return;
    if (pastThreshold(ev.clientX - x0, ev.clientY - y0, TOUCH_SLOP)) stop();
  };
  // The caller's own pointerup on the handle still runs (it comes later).
  const end = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) stop();
  };
  const touchMove = (ev: TouchEvent) => {
    if (state === "active" && ev.cancelable) ev.preventDefault();
  };
  const menu = (ev: Event) => ev.preventDefault();
  const timer = pen
    ? 0
    : window.setTimeout(() => {
        if (state !== "pending") return;
        state = "active";
        handle?.removeAttribute("data-drag-pressing");
        window.getSelection()?.removeAllRanges();
        lowered = liftFeedback(handle, options.lift);
        begin();
      }, LONG_PRESS_MS);
  window.addEventListener("pointermove", move, { capture: true, passive: true });
  window.addEventListener("pointerup", end, true);
  window.addEventListener("pointercancel", end, true);
  window.addEventListener("touchmove", touchMove, { capture: true, passive: false });
  window.addEventListener("contextmenu", menu, true);
  window.addEventListener("blur", stop);
  if (pen) {
    state = "active";
    begin();
  } else handle?.setAttribute("data-drag-pressing", "");
  return stop;
}

/**
 * startPointerDrag for a component: one drag at a time, stopped when the
 * component goes away.
 */
export function usePointerDrag() {
  const current = useRef<(() => void) | null>(null);
  useSubscription(() => () => current.current?.(), []);
  return useCallback((event: Press, options: PointerDragOptions) => {
    current.current?.();
    current.current = startPointerDrag(event, options);
    return current.current;
  }, []);
}
