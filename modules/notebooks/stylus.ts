// Drawing with a pen: Apple Pencil, Android styluses, Surface and Wacom pens.
// Shared by the whiteboard and the image annotator.
//
// - Pen-only drawing: once a pen has drawn on a device, fingers move and zoom
//   instead of drawing, so a hand resting on the screen leaves no marks (can be
//   switched off; remembered per device).
// - Palm rejection: a touch while the pen draws, hovers or was lifted a
//   moment ago is the hand holding it – it never draws, also with pen-only
//   drawing switched off. On a surface being drawn on it does not scroll
//   either, and stays the hand until it lifts (createPalmGuard, #441).
// - Pressure sets the stroke width; readings of 0 (the first contact) and
//   jitter are evened out (pushPressure).
// - Scribble (handwriting into text fields) runs past a field's edges: the
//   pen next to the focused field writes, it does not draw (writingInField).
// - A pen that some e-ink tablets report as a touch now and then (hovering
//   as a pen, touching as a finger, #1022): a touch where the pen hovers
//   or lifted a moment ago is the pen itself (penAsTouch) – it draws, also
//   with pen-only drawing, and is never taken for the palm. Seen twice,
//   pen-only drawing switched on by that pen goes off again (notePenAsTouch).
// - The eraser end or button of a pen erases.
// - Fast strokes keep every point the device measured (coalesced events).
// - Apple Pencil double-tap and squeeze reach the page from the iPad app
//   (flowplan-app) as "flowplan:pencil" events with the action set in the
//   system settings.
import type { PointerEvent as ReactPointerEvent } from "react";
import { z } from "zod";

const PEN_ONLY = "flowplan-pen-only";
// Set while pen-only drawing is on because a pen was seen (notePen), not
// because the person chose it.
const PEN_ONLY_AUTO = "flowplan-pen-only-auto";

// "on", "off" or "auto" (not decided yet: switches on with the first pen).
export function penOnlySetting(): "on" | "off" | "auto" {
  try {
    const value = localStorage.getItem(PEN_ONLY);
    return value === "1" ? "on" : value === "0" ? "off" : "auto";
  } catch {
    return "auto";
  }
}
export function setPenOnly(on: boolean) {
  try {
    localStorage.setItem(PEN_ONLY, on ? "1" : "0");
    // Off is the person's choice (or notePenAsTouch's) from then on. On is
    // stored again right after notePen (the editor's state): it stays automatic.
    if (!on) localStorage.removeItem(PEN_ONLY_AUTO);
  } catch {}
}
// A pen touched the screen: from now on fingers navigate, unless switched off.
export function notePen(event: { pointerType: string }) {
  if (event.pointerType !== "pen" || penOnlySetting() !== "auto") return false;
  setPenOnly(true);
  try {
    localStorage.setItem(PEN_ONLY_AUTO, "1");
  } catch {}
  return true;
}
// The pen came as a touch (penAsTouch): this device reports its pen as a
// finger, too, and pen-only drawing would drop those strokes. Pen-only
// drawing that a pen switched on (not the person) goes off at the second
// time – a finger that once landed by the pen does not switch it off.
// Whether it went off now.
let penAsTouchSeen = 0;
export function notePenAsTouch() {
  penAsTouchSeen++;
  if (penAsTouchSeen < 2) return false;
  try {
    if (penOnlySetting() !== "on" || localStorage.getItem(PEN_ONLY_AUTO) !== "1") return false;
  } catch {
    return false;
  }
  setPenOnly(false);
  return true;
}
// Should this pointer draw, when pen-only drawing is on?
export const drawsWith = (event: { pointerType: string }, penOnly: boolean) => !penOnly || event.pointerType !== "touch";

// The eraser end of a pen (or its eraser button): buttons bit 32 / button 5.
export const isEraser = (event: { pointerType: string; buttons: number; button: number }) =>
  event.pointerType === "pen" && ((event.buttons & 32) !== 0 || event.button === 5);

// A pen hovering above the screen (Apple Pencil hover, pens with hover).
export const isHovering = (event: { pointerType: string; buttons: number }) => event.pointerType === "pen" && event.buttons === 0;

export type StylusSample = { clientX: number; clientY: number; pressure: number };
// Every point since the last event, oldest first.
export function samples(event: ReactPointerEvent | PointerEvent): StylusSample[] {
  const native = ("nativeEvent" in event ? event.nativeEvent : event);
  const list = z.util.getParsedType(native.getCoalescedEvents) === "function" ? native.getCoalescedEvents() : [];
  return (list.length ? list : [native]).map((e) => ({ clientX: e.clientX, clientY: e.clientY, pressure: e.pressure }));
}

// What the Apple Pencil's double-tap or squeeze should do (Settings → Apple
// Pencil on the iPad).
export type PencilAction = {
  gesture: "tap" | "squeeze";
  preferred: "switchEraser" | "switchPrevious" | "showColorPalette" | "showInkAttributes" | "showContextualPalette" | "ignore";
};
export const PENCIL_EVENT = "flowplan:pencil";
export function onPencilAction(listener: (action: PencilAction) => void) {
  const handle = ({ detail }: Event & { detail?: PencilAction }) => {
    if (detail && (detail.gesture === "tap" || detail.gesture === "squeeze")) listener(detail);
  };
  window.addEventListener(PENCIL_EVENT, handle);
  return () => window.removeEventListener(PENCIL_EVENT, handle);
}

// ---- Palm rejection ----

// How long after the pen was last seen (drawing, hovering, lifting) a touch
// still counts as the palm.
export const PALM_MS = 600;
// A contact this wide (CSS pixels, Touch.radiusX/Y × 2 or PointerEvent
// width/height) is a palm or the side of the hand, not a fingertip.
export const PALM_SIZE = 40;
// The pen counts as down at most this long without an event of its own
// (a pointerup that never came: the element went away under it).
const PEN_DOWN_MAX = 5000;
let lastPen = Number.NEGATIVE_INFINITY;
let penDown = false;
// Where the pen was last seen (client pixels).
let penAt: { x: number; y: number } | null = null;
const penReading = (value: number | undefined): value is number =>
  Number.isFinite(value) || Number.isNaN(value) || value === Infinity || value === -Infinity;
// Any pointer event: a pen's marks the pen as near; with `buttons` it also
// says whether the tip (or the eraser end) touches the screen – a pen held
// still on the screen sends no events but is still drawing.
export function notePenActivity(event: { pointerType: string; buttons?: number; clientX?: number; clientY?: number }, now = Date.now()) {
  if (event.pointerType !== "pen") return;
  lastPen = now;
  if (penReading(event.buttons)) penDown = (event.buttons & (1 | 32)) !== 0;
  if (penReading(event.clientX) && penReading(event.clientY)) penAt = { x: event.clientX, y: event.clientY };
}
// The pen touches the screen, or was seen within `within` ms.
export const penNear = (now = Date.now(), within = PALM_MS) => (penDown && now - lastPen < PEN_DOWN_MAX) || now - lastPen < within;
// A finger on the screen while the pen is near: the hand holding it.
export const palmLikely = (event: { pointerType: string }, now = Date.now(), within = PALM_MS) => event.pointerType === "touch" && penNear(now, within);
// Changing the setting starts over (the next finger is meant).
export function forgetPen() {
  lastPen = Number.NEGATIVE_INFINITY;
  penDown = false;
  penAt = null;
}
// How close (CSS pixels) to where the pen was last seen a touch is the pen.
export const PEN_REACH = 40;
// The pen itself, reported as a touch (#1022): some e-ink tablets (and
// their web views) report their stylus hovering as a pen but touching the
// screen as a finger, or now and then. A touch that comes down where the
// pen hovers or lifted a moment ago, with the pen not on the screen, is the
// pen: the hand holding it is never at its tip, and never that narrow.
export const penAsTouch = (
  event: { pointerType: string; clientX: number; clientY: number; width?: number; height?: number },
  now = Date.now(),
  within = PALM_MS,
) =>
  event.pointerType === "touch" &&
  !!penAt &&
  !(penDown && now - lastPen < PEN_DOWN_MAX) &&
  now - lastPen < within &&
  Math.hypot(event.clientX - penAt.x, event.clientY - penAt.y) <= PEN_REACH &&
  !palmSized(event);

type TouchPoint = { identifier: number; radiusX?: number; radiusY?: number };
// A contact as wide as a palm.
export const palmSized = (touch: { radiusX?: number; radiusY?: number; width?: number; height?: number }) =>
  Math.max(2 * (touch.radiusX || 0), 2 * (touch.radiusY || 0), touch.width || 0, touch.height || 0) > PALM_SIZE;

// The hand on a surface drawn on with a pen (#441), by Touch.identifier:
// every touch while the pen is near (down, or seen within `within` ms), and
// every palm-sized one, is the hand – and stays it until it lifts, also once the pen has
// been away for longer (the resting hand slides on to the next line). Its
// touchstart and touchmove are cancelled, so it neither scrolls nor zooms
// the page. A finger that comes down with the pen away scrolls as before.
export function createPalmGuard({ within = PALM_MS }: { within?: number } = {}) {
  const hand = new Set<number>();
  return {
    // touchstart / touchmove: whether the event is the hand's (cancel it).
    check(touches: ArrayLike<TouchPoint>, now = Date.now()) {
      const near = penNear(now, within);
      let palm = false;
      for (const touch of Array.from(touches)) {
        if (near || palmSized(touch)) hand.add(touch.identifier);
        if (hand.has(touch.identifier)) palm = true;
      }
      return palm;
    },
    // touchend / touchcancel: the lifted touches are gone.
    lift(changed: ArrayLike<TouchPoint>) {
      for (const touch of Array.from(changed)) hand.delete(touch.identifier);
    },
    has: (identifier: number) => hand.has(identifier),
    clear: () => hand.clear(),
  };
}

// Two fingers scrolling a surface that holds the page still (a drawing
// block being drawn on, #441): the centre of the touches that are not the
// hand (createPalmGuard), from one touchmove to the next. Fewer than two
// such fingers, or other fingers than before, start over.
type PanTouch = { identifier: number; clientX: number; clientY: number };
export function createTwoFingerPan() {
  let last: { ids: string; x: number; y: number } | null = null;
  return {
    // How far the fingers moved since the last call (screen pixels; the
    // page scrolls the other way), or null.
    move(touches: ArrayLike<PanTouch>, isHand: (identifier: number) => boolean): { dx: number; dy: number } | null {
      const fingers = Array.from(touches).filter((touch) => !isHand(touch.identifier));
      if (fingers.length < 2) return (last = null);
      const ids = fingers
        .map((touch) => touch.identifier)
        .sort((a, b) => a - b)
        .join(" ");
      const x = fingers.reduce((sum, touch) => sum + touch.clientX, 0) / fingers.length;
      const y = fingers.reduce((sum, touch) => sum + touch.clientY, 0) / fingers.length;
      const moved = last?.ids === ids ? { dx: x - last.x, dy: y - last.y } : null;
      last = { ids, x, y };
      return moved;
    },
    reset: () => {
      last = null;
    },
  };
}

// ---- Pressure ----

// The pressures of a stroke, one per point (0–1, two decimals; 0.5 for pens
// without pressure). A pen often reports 0 at first contact and now and then
// in between: those points take the last value, and the first real reading
// fills in the points before it. Changes are smoothed a little, so the
// outline does not wobble with the sensor's noise.
export type PressureTrack = { pressures: number[]; measured?: boolean };
const UNKNOWN_PRESSURE = 0.5;
const MIN_PRESSURE = 0.05;
// The share of a new reading in the next value.
const PRESSURE_SMOOTHING = 0.6;
const round2 = (n: number) => Math.round(n * 100) / 100;
export function pushPressure(track: PressureTrack, raw: number) {
  const list = track.pressures;
  const value = Number.isFinite(raw) && raw > 0 ? Math.min(1, Math.max(MIN_PRESSURE, raw)) : null;
  if (value === null) {
    list.push(list.length ? list[list.length - 1] : UNKNOWN_PRESSURE);
    return;
  }
  if (!track.measured) {
    track.measured = true;
    list.fill(round2(value));
    list.push(round2(value));
    return;
  }
  const last = list[list.length - 1];
  list.push(round2(last + (value - last) * PRESSURE_SMOOTHING));
}

// ---- Scribble ----

const webkitTouch = z.custom<{ touchType?: unknown }>((value) => Object(value) === value);
// A touch event of the Apple Pencil (WebKit's Touch.touchType "stylus").
// Cancelling its touchstart keeps WebKit from starting Scribble, the
// callout or a text selection under the pen.
export const stylusTouch = (event: { touches: ArrayLike<unknown> }) =>
  Array.from(event.touches).some((touch) => {
    if (touch == null) throw new TypeError("Cannot read properties of " + touch + " (reading 'touchType')");
    return webkitTouch.safeParse(touch).data?.touchType === "stylus";
  });

// How far handwriting may run past the edges of the field it goes into.
export const SCRIBBLE_MARGIN = 40;
type Box = { left: number; top: number; right: number; bottom: number };
export const nearBox = (x: number, y: number, box: Box | null | undefined, margin = SCRIBBLE_MARGIN) =>
  !!box && x >= box.left - margin && x <= box.right + margin && y >= box.top - margin && y <= box.bottom + margin;
// A pen coming down next to the focused text field is writing into it
// (Scribble on the iPad): the board leaves it alone, and the field stays
// open should the browser take the focus away for it (stillWriting).
let lastWriting = Number.NEGATIVE_INFINITY;
export function writingInField(event: { pointerType: string; clientX: number; clientY: number }, now = Date.now()) {
  if (event.pointerType !== "pen" || globalThis.document === undefined) return false;
  const field = document.activeElement;
  if (!field?.matches?.("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]), textarea, [contenteditable=''], [contenteditable='true']"))
    return false;
  if (!nearBox(event.clientX, event.clientY, field.getBoundingClientRect())) return false;
  lastWriting = now;
  return true;
}
// A field losing the focus right after such a pen: it keeps it.
export const stillWriting = (now = Date.now()) => now - lastWriting < 400;
