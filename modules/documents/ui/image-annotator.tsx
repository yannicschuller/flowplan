"use client";
// Marking up a photo in a document: pen, highlighter, arrow, rectangle,
// ellipse and text in a few colours. Shapes are kept in the image's own
// pixels, so they stay sharp at any size. Saving writes a new image with the
// markings; the original and the shapes stay on the image, so the markings
// can be changed or removed later without loss.
//
// The image can be zoomed (fit … 8×) and panned inside its frame
// (modules/documents/image-markup-view.ts, modules/shared/pinch-zoom.ts): two fingers pinch and pan,
// ⌘/Ctrl + wheel and a trackpad pinch zoom around the pointer, a plain
// wheel or two-finger scroll pans, the keys + / − / 0 zoom and fit. The view
// is only drawn – markings are always kept in image pixels. With pen-only
// drawing (modules/notebooks/stylus.ts, shared with PDFs and whiteboards) one finger pans
// and never draws; without it one finger draws and two zoom.
//
// Markings stay editable (#856 follow-up, modules/documents/image-markup-edit.ts): the
// select tool – and the text tool on a text – picks one with a tap or click
// and shows a frame; dragging it or its move handle moves it, the corner
// handle resizes text (its font size) and shapes, the arrow keys nudge,
// Delete removes, Esc lets go, a double-click or double-tap edits a text in
// its own colour and size. Tab goes from marking to marking. Each change is
// one undo step.
import { z } from "zod";
import { elementOf } from "@/modules/ui/dom-target";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { documentError, useDocumentScope } from "./document-action";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { Fragment, useEffectEvent, useId, useRef, useState } from "react";
import {
  ArrowArcLeft,
  ArrowArcRight,
  ArrowUpRight,
  ArrowsOutCardinal,
  ArrowsOutSimple,
  Circle,
  Cursor,
  Eraser,
  HighlighterCircle,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  PencilSimple,
  Square,
  TextT,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { drawsWith, isEraser, notePen, notePenActivity, onPencilAction as subscribePencilActions, palmLikely, penOnlySetting, samples, stylusTouch, type PencilAction } from "@/modules/notebooks/stylus";
import { FRAME_VIEW, distance, frameZoom, framePan, framePinch, midpoint, pinchFactor, resizeView, settleView, wheelFactor, type FrameView, type XY } from "@/modules/shared/pinch-zoom";
import { MARKUP_ZOOM, clampView, imageToScreen, pixelScale, screenToImage, stepView, wheelPan } from "@/modules/documents/image-markup-view";
import {
  MAX_SHAPES,
  TEXT_FONT,
  TEXT_LINE,
  TEXT_SIZE_LIMITS,
  boxOnScreen,
  canUndo,
  estimateWidth,
  parseShapes,
  halfLine,
  historyOf,
  markAt,
  movedShape,
  recordChange,
  redoChange,
  replaced,
  resizable,
  resizedShape,
  shapeBounds,
  shapeHit,
  textSize,
  undoChange,
  type Box,
  type MarkupHistory,
  type Measure,
  type Point,
  type Shape,
} from "@/modules/documents/image-markup-edit";
import { Modal } from "@/modules/ui/ui/ui";
import { shortcutLetter } from "@/modules/ui/keymap";

export { parseShapes, shapeHit, type Shape };
type Tool = "select" | "pen" | "marker" | "arrow" | "rect" | "ellipse" | "text" | "eraser";

const COLORS = ["#e03131", "#f08c00", "#fab005", "#2f9e44", "#1c7ed6", "#212529", "#ffffff"];
const WIDTHS = [1, 2, 4];
// A finger that moves less than this (screen pixels) taps.
const TAP_MOVE = 10;
// How near (screen pixels) a tap or click must be to select a marking.
const PICK = { mouse: 6, touch: 14 };
// The frame of a selected marking is at least this big (screen pixels), so
// its handles never lie on top of each other.
const FRAME_MIN = 64;
// Room the move handle needs beside the frame (screen pixels).
const MOVE_ROOM = 46;
// Two taps on the same text within this time (ms) edit it.
const DOUBLE_TAP = 500;

type Layout = { fit: number; width: number; height: number };
type Gesture =
  | { kind: "pinch"; start: FrameView & { mid: XY; distance: number } }
  // `onImage`: it began on the image (the stage captures the pointer, so
  // the pointer's later events name the stage, not the canvas).
  | { kind: "pan"; id: number; from: XY; view: FrameView; moved: boolean; onImage?: boolean };

// Draws the markings; `unit` is the line width of size 1 in image pixels.
function drawMarks(ctx: CanvasRenderingContext2D, marks: Shape[], unit: number) {
  for (const mark of marks) {
    ctx.save();
    ctx.strokeStyle = mark.color;
    ctx.fillStyle = mark.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const width = mark.width * unit;
    if (mark.type === "pen" || mark.type === "marker") {
      if (mark.type === "marker") {
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = width * 5;
      } else ctx.lineWidth = width;
      ctx.beginPath();
      mark.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (mark.points.length === 1) ctx.lineTo(mark.points[0][0] + 0.1, mark.points[0][1]);
      ctx.stroke();
    } else if (mark.type === "rect" || mark.type === "ellipse") {
      ctx.lineWidth = width;
      const [x1, y1] = mark.from,
        [x2, y2] = mark.to;
      ctx.beginPath();
      if (mark.type === "rect") ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      else ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (mark.type === "arrow") {
      ctx.lineWidth = width;
      const [x1, y1] = mark.from,
        [x2, y2] = mark.to;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(10 * unit, width * 4);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle - 0.45), y2 - head * Math.sin(angle - 0.45));
      ctx.lineTo(x2 - head * Math.cos(angle + 0.45), y2 - head * Math.sin(angle + 0.45));
      ctx.closePath();
      ctx.fill();
    } else if (mark.type === "text") {
      const size = textSize(mark, unit);
      ctx.font = TEXT_FONT(size);
      ctx.textBaseline = "top";
      // A light outline keeps the text readable on any photo.
      ctx.lineWidth = Math.max(2, size / 8);
      ctx.strokeStyle = mark.color === "#ffffff" ? "rgba(0,0,0,.6)" : "rgba(255,255,255,.85)";
      ctx.strokeText(mark.text, mark.at[0], mark.at[1]);
      ctx.fillText(mark.text, mark.at[0], mark.at[1]);
    }
    ctx.restore();
  }
}

export type AnnotationResult = { blob: Blob; shapes: string; original: string };

// A text being typed: a new one, or the text marking `index` edited again.
type Typing = { at: Point; text: string; index: number | null };
// A selected marking being moved or resized, by dragging it or a handle.
type Drag = {
  kind: "move" | "size";
  pointer: number;
  index: number;
  start: Point;
  screen: XY;
  shape: Shape;
  box: Box;
  before: Shape[];
  moved: boolean;
  handle: boolean;
};

export function ImageAnnotator(props: Parameters<typeof ImageForm>[0]) {
  return <ImageForm key={JSON.stringify([props.src, props.original])} {...props} />;
}

function ImageForm({
  src,
  original,
  annotations,
  onSave,
  onClose,
}: {
  src: string;
  original?: string | null;
  annotations?: string | null;
  onSave: (result: AnnotationResult) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  // Markings are drawn on the original; an image without one is its own.
  const base = original || src;
  const currentImage = useDocumentScope(base);
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const [unit, setUnit] = useState(1);
  const [ready, setReady] = useState(false),
    [failed, setFailed] = useState(false),
    // The markings and their undo history (modules/documents/image-markup-edit.ts).
    [history, setHistory] = useState<MarkupHistory>(() => historyOf(original ? parseShapes(annotations) : [])),
    [tool, setTool] = useState<Tool>("pen"),
    [color, setColor] = useState(COLORS[0]),
    [width, setWidth] = useState(2),
    [draft, setDraftState] = useState<Shape | null>(null),
    [typing, setTypingState] = useState<Typing | null>(null),
    [selected, setSelected] = useState<number | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const marks = history.shapes;
  const current = selected !== null && selected < marks.length ? selected : null;
  // How the image fits the dialog, and the zoom and pan inside that frame.
  const [layout, setLayout] = useState<Layout>({ fit: 1, width: 0, height: 0 });
  const [view, setView] = useState<FrameView>(FRAME_VIEW);
  const viewRef = useRef(view);
  // The shape being drawn, current between renders (pointer events come
  // faster than React renders: no point of a stroke is lost).
  const draftRef = useRef<Shape | null>(null);
  const setDraft = (next: Shape | null) => {
    draftRef.current = next;
    setDraftState(next);
  };
  // The text being typed, current between renders (Enter and the blur that
  // follows commit it once).
  const typingRef = useRef<Typing | null>(null);
  const setTyping = (next: Typing | null) => {
    typingRef.current = next;
    setTypingState(next);
  };
  const layoutRef = useRef(layout);
  const apply = (next: FrameView) => {
    viewRef.current = next;
    setView(next);
  };
  // Fingers on the stage (canvas pixels) and the gesture they make.
  const touches = useRef(new Map<number, XY>());
  const gesture = useRef<Gesture | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const activePen = useRef(false);
  // Pen-only drawing (modules/notebooks/stylus.ts): once a pen draws, fingers do not.
  const penOnly = useRef(penOnlySetting() === "on");
  const erasing = useRef(false);
  // The markings when an eraser stroke began (one undo step).
  const eraseBefore = useRef<Shape[] | null>(null);
  // The pointer drawing or erasing: a palm next to the pen is ignored.
  const active = useRef<number | null>(null);
  const previousTool = useRef<Tool>("pen");
  // Moving or resizing the selected marking; the last tap on a marking
  // (a second one on a text edits it); arrow keys in a row (one undo step).
  const drag = useRef<Drag | null>(null);
  const lastTap = useRef<{ index: number; time: number } | null>(null);
  const nudging = useRef<{ index: number; time: number } | null>(null);
  const markButtons = useRef(new Map<number, HTMLButtonElement>());
  const keysHint = useId();
  // Text is measured as the canvas draws it.
  const [measure, setMeasure] = useState<Measure>(() => estimateWidth);

  useSubscription(() => {
    const img = new window.Image();
    img.onload = () => {
      image.current = img;
      setUnit(Math.max(1, Math.min(img.naturalWidth, img.naturalHeight) / 500));
      const ctx = document.createElement("canvas").getContext("2d");
      if (ctx) {
        const measureText: Measure = (text, size) => {
          ctx.font = TEXT_FONT(size);
          return ctx.measureText(text).width;
        };
        setMeasure(() => measureText);
      }
      setReady(true);
    };
    img.onerror = () => setFailed(true);
    img.src = base;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [base]);

  // The canvas shows the photo as large as the dialog allows (the frame);
  // zoomed, it shows a part of it.
  useSubscription(() => {
    if (!ready) return () => {};
    const measureFrame = () => {
      const img = image.current;
      if (!img) return;
      // Within the stage (its padding: 8 px) and the dialog (at most 85 % of
      // the window high), below the tools (one or two rows) and the title and
      // above the buttons.
      const box = stage.current,
        tools = box?.parentElement?.querySelector(".annotator-tools");
      const maxW = Math.min(window.innerWidth - 80, 1100, box ? box.clientWidth - 16 : Infinity),
        maxH = window.innerHeight * 0.85 - 200 - (tools?.getBoundingClientRect().height ?? 40);
      const fit = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
      const next = { fit, width: Math.round(img.naturalWidth * fit), height: Math.round(img.naturalHeight * fit) };
      const before = layoutRef.current;
      if (before.fit === next.fit && before.width === next.width && before.height === next.height) return;
      if (before.width) apply(resizeView(viewRef.current, before, next));
      layoutRef.current = next;
      setLayout(next);
    };
    measureFrame();
    window.addEventListener("resize", measureFrame);
    return () => window.removeEventListener("resize", measureFrame);
  }, [ready]);
  // The text being edited again is shown in its field, not on the canvas.
  const editing = typing?.index ?? null;
  useLayoutSync(() => {
    const el = canvas.current,
      img = image.current;
    if (!ready || !el || !img || !layout.width) return;
    const ratio = window.devicePixelRatio || 1;
    const w = Math.round(layout.width * ratio),
      h = Math.round(layout.height * ratio);
    if (el.width !== w || el.height !== h) {
      el.width = w;
      el.height = h;
      el.style.width = `${layout.width}px`;
      el.style.height = `${layout.height}px`;
    }
    const ctx = el.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const k = pixelScale(view, layout.fit) * ratio;
    ctx.setTransform(k, 0, 0, k, view.pan.x * ratio, view.pan.y * ratio);
    ctx.drawImage(img, 0, 0);
    const shown = editing === null ? marks : marks.filter((_, i) => i !== editing);
    drawMarks(ctx, draft ? [...shown, draft] : shown, unit);
  }, [ready, layout, view, marks, draft, unit, editing]);

  const size = () => ({ width: layoutRef.current.width, height: layoutRef.current.height });
  // A point of the screen on the canvas (CSS pixels from its top left).
  const local = (clientX: number, clientY: number): XY => {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };
  const toImage = (clientX: number, clientY: number): Point => {
    const p = screenToImage(viewRef.current, layoutRef.current.fit, local(clientX, clientY));
    return [p.x, p.y];
  };
  const point = (event: React.PointerEvent): Point => toImage(event.clientX, event.clientY);
  // Image pixels per screen pixel now.
  const screenPixel = () => 1 / (pixelScale(viewRef.current, layoutRef.current.fit) || 1);
  const add = (mark: Shape) => setHistory((h) => recordChange(h, [...h.shapes, mark].slice(-MAX_SHAPES)));
  // The marking under a point, as a tap or click picks it.
  const pickAt = (p: Point, pointerType: string) => markAt(marks, p, (pointerType === "mouse" ? PICK.mouse : PICK.touch) * screenPixel(), unit, measure);

  // Ends the text being typed: a new text is added, a text edited again
  // keeps its colour and size (only its words change; emptied, it goes).
  // `select`: the text stays selected (Enter).
  function commitText(select = false) {
    const now = typingRef.current;
    if (!now) return;
    setTyping(null);
    const text = now.text.trim().slice(0, 200);
    if (now.index !== null) {
      const index = now.index;
      setHistory((h) => {
        const mark = h.shapes[index];
        if (mark?.type !== "text") return h;
        if (!text) return recordChange(h, h.shapes.filter((_, i) => i !== index));
        return mark.text === text ? h : recordChange(h, replaced(h.shapes, index, { ...mark, text }));
      });
      setSelected(text ? index : null);
      return;
    }
    if (!text) return;
    add({ type: "text", color, width, at: now.at, text });
    if (select) setSelected(Math.min(marks.length, MAX_SHAPES - 1));
  }
  // Esc while typing: a new text is dropped, an edited one stays as it was.
  function cancelText() {
    const now = typingRef.current;
    setTyping(null);
    if (now?.index !== null && now?.index !== undefined) setSelected(now.index);
  }
  function editText(index: number) {
    const mark = marks[index];
    if (mark?.type !== "text") return;
    commitText();
    setSelected(index);
    setTyping({ at: mark.at, text: mark.text, index });
  }
  function choose(next: Tool) {
    commitText();
    if (next !== "select") setSelected(null);
    setTool((now) => {
      if (now !== next) previousTool.current = now;
      return next;
    });
  }
  // Apple Pencil double-tap and squeeze (iPad app): eraser, previous tool or pen.
  const pencilAction = useEffectEvent(({ preferred }: PencilAction) => {
    if (preferred === "switchEraser") choose(tool === "eraser" ? (previousTool.current === "eraser" ? "pen" : previousTool.current) : "eraser");
    else if (preferred === "switchPrevious") choose(previousTool.current);
    else if (preferred !== "ignore") choose("pen");
  });
  useSubscription(() => subscribePencilActions((action) => pencilAction(action)), []);
  // Erasing changes the list as the eraser moves; the stroke is recorded as
  // one undo step when it ends.
  function erase(points: Point[]) {
    const tolerance = 8 * screenPixel();
    setHistory((h) => {
      const kept = h.shapes.filter((mark) => !points.some((p) => shapeHit(mark, p, tolerance + halfLine(mark, unit), unit, measure)));
      return kept.length === h.shapes.length ? h : { ...h, shapes: kept };
    });
  }
  function endErase() {
    const before = eraseBefore.current;
    eraseBefore.current = null;
    if (before) setHistory((h) => recordChange(h, h.shapes, before));
  }
  function placeText(event: React.PointerEvent) {
    commitText();
    setSelected(null);
    setTyping({ at: point(event), text: "", index: null });
  }

  // The selected marking (or a handle of its frame) follows the pointer;
  // the drag is one undo step.
  function beginDrag(kind: Drag["kind"], index: number, event: React.PointerEvent, handle: boolean) {
    const initialMark = marks[index];
    if (!initialMark) return;
    drag.current = {
      kind,
      pointer: event.pointerId,
      index,
      start: point(event),
      screen: local(event.clientX, event.clientY),
      shape: initialMark,
      box: shapeBounds(initialMark, unit, measure),
      before: marks,
      moved: false,
      handle,
    };
  }
  function moveDrag(event: React.PointerEvent) {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return false;
    if (!d.moved) {
      // A click or tap that wobbles a little moves nothing.
      const s = local(event.clientX, event.clientY);
      const still = d.handle ? 1 : event.pointerType === "mouse" ? 3 : TAP_MOVE;
      if (Math.hypot(s.x - d.screen.x, s.y - d.screen.y) < still) return true;
      d.moved = true;
    }
    const p = point(event);
    const dx = p[0] - d.start[0],
      dy = p[1] - d.start[1];
    const next = d.kind === "move" ? movedShape(d.shape, dx, dy) : resizedShape(d.shape, d.box, dx, dy, unit);
    setHistory((h) => (h.shapes[d.index] ? { ...h, shapes: replaced(h.shapes, d.index, next) } : h));
    return true;
  }
  function endDrag(event: React.PointerEvent, cancel = false) {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return null;
    drag.current = null;
    if (cancel) setHistory((h) => ({ ...h, shapes: d.before }));
    else if (d.moved) setHistory((h) => recordChange(h, h.shapes, d.before));
    return d;
  }
  // A tap or click on a marking; the second on the same text edits it.
  function tapMark(index: number) {
    const now = Date.now(),
      last = lastTap.current;
    lastTap.current = { index, time: now };
    if (last && last.index === index && now - last.time < DOUBLE_TAP && marks[index]?.type === "text") {
      lastTap.current = null;
      editText(index);
    }
  }
  // Does a tap or click with this tool pick the marking (or place text)?
  const picks = (index: number | null) => index !== null && (tool === "select" || (tool === "text" && marks[index]?.type === "text"));
  // A finger that only pans (pen-only drawing) taps: it selects a marking
  // with the select or text tool, or places text.
  function fingerTap(event: React.PointerEvent) {
    if (tool !== "select" && tool !== "text") return;
    if (typingRef.current) {
      const wasEdit = typingRef.current.index !== null;
      commitText();
      if (wasEdit) return;
    }
    const index = pickAt(point(event), event.pointerType);
    if (picks(index)) {
      setSelected(index);
      tapMark(index!);
      return;
    }
    setSelected(null);
    if (tool === "text") placeText(event);
  }
  // Changes the selected marking: one undo step, or – arrow keys pressed in
  // a row – together with the change before.
  function changeSelected(change: (shape: Shape) => Shape, inARow = false) {
    if (current === null) return;
    const index = current,
      now = Date.now(),
      last = nudging.current;
    const together = inARow && !!last && last.index === index && now - last.time < 1000;
    nudging.current = inARow ? { index, time: now } : null;
    setHistory((h) => {
      const selectedMark = h.shapes[index];
      if (!selectedMark) return h;
      const next = replaced(h.shapes, index, change(selectedMark));
      return together ? { ...h, shapes: next } : recordChange(h, next);
    });
  }
  function removeSelected() {
    if (current === null) return;
    const index = current;
    setHistory((h) => recordChange(h, h.shapes.filter((_, i) => i !== index)));
    setSelected(null);
  }
  // The arrow keys: one screen pixel, ten with Shift.
  const arrow = (event: { key: string; shiftKey: boolean }) => {
    const dx = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const dy = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const step = (event.shiftKey ? 10 : 1) * screenPixel();
    return dx || dy ? { dx: dx * step, dy: dy * step } : null;
  };
  // A colour or line width picked while a marking is selected changes it too.
  function pickColor(next: string) {
    setColor(next);
    if (current !== null && marks[current].color !== next) changeSelected((mark) => ({ ...mark, color: next }));
  }
  function pickWidth(next: number) {
    setWidth(next);
    if (current === null || marks[current].width === next) return;
    changeSelected((mark) => {
      // A resized text keeps its proportion to the line width.
      if (mark.type === "text" && mark.size) {
        const size = Math.min(TEXT_SIZE_LIMITS.max, Math.max(TEXT_SIZE_LIMITS.min, (mark.size * (1 + next / 2)) / (1 + mark.width / 2)));
        return { ...mark, width: next, size: Math.round(size * 100) / 100 };
      }
      return { ...mark, width: next };
    });
  }
  // Two fingers: from now on they zoom and pan.
  function startPinch() {
    const [a, b] = [...touches.current.values()];
    gesture.current = { kind: "pinch", start: { ...viewRef.current, mid: midpoint(a, b), distance: distance(a, b) } };
  }
  // A drawing, erasing or moving pointer stops (a second finger came).
  function stopDrawing() {
    if (erasing.current) endErase();
    active.current = null;
    erasing.current = false;
    activePen.current = false;
    setDraft(null);
    const d = drag.current;
    if (d) {
      drag.current = null;
      setHistory((h) => ({ ...h, shapes: d.before }));
    }
  }
  function onDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!ready || !canvas.current || elementOf(event.target)?.closest("input, .annotator-handle")) return;
    notePenActivity(event);
    if (notePen(event)) penOnly.current = true;
    if (event.pointerType === "touch") {
      // The hand holding the pen, while it draws or a moment after: nothing.
      if (activePen.current || palmLikely(event)) return;
      touches.current.set(event.pointerId, local(event.clientX, event.clientY));
      event.currentTarget.setPointerCapture?.(event.pointerId);
      if (touches.current.size >= 2) {
        event.preventDefault();
        // A stroke (or a move) the first finger began is none.
        if (active.current !== null || drag.current) stopDrawing();
        if (touches.current.size === 2) startPinch();
        return;
      }
      // Pen-only: a finger pans (and taps text in place, or a marking).
      if (!drawsWith(event, penOnly.current)) {
        event.preventDefault();
        const onImage = event.target === canvas.current;
        gesture.current = { kind: "pan", id: event.pointerId, from: local(event.clientX, event.clientY), view: viewRef.current, moved: false, onImage };
        return;
      }
    }
    if (event.target !== canvas.current) return;
    if (active.current !== null && active.current !== event.pointerId) return;
    if (drag.current) return;
    event.preventDefault();
    const p = point(event);
    if (tool === "eraser" || isEraser(event)) {
      commitText();
      setSelected(null);
      event.currentTarget.setPointerCapture?.(event.pointerId);
      active.current = event.pointerId;
      activePen.current = event.pointerType === "pen";
      erasing.current = true;
      eraseBefore.current = marks;
      erase([p]);
      return;
    }
    if (tool === "select" || tool === "text") {
      // A click or tap while typing first ends the text (an edited one
      // may go when emptied: nothing else happens then).
      if (typingRef.current) {
        const wasEdit = typingRef.current.index !== null;
        commitText();
        if (wasEdit) return;
      }
      const index = pickAt(p, event.pointerType);
      if (picks(index)) {
        setSelected(index);
        event.currentTarget.setPointerCapture?.(event.pointerId);
        beginDrag("move", index!, event, false);
        return;
      }
      setSelected(null);
      if (tool === "text") return placeText(event);
      // The select tool on the image itself: the mouse or pen pans it.
      event.currentTarget.setPointerCapture?.(event.pointerId);
      gesture.current = { kind: "pan", id: event.pointerId, from: local(event.clientX, event.clientY), view: viewRef.current, moved: false };
      return;
    }
    setSelected(null);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    active.current = event.pointerId;
    activePen.current = event.pointerType === "pen";
    setDraft(tool === "pen" || tool === "marker" ? { type: tool, color, width, points: [p] } : { type: tool, color, width, from: p, to: p });
  }
  function onMove(event: React.PointerEvent<HTMLDivElement>) {
    notePenActivity(event);
    if (!canvas.current) return;
    const g = gesture.current;
    if (touches.current.has(event.pointerId)) {
      touches.current.set(event.pointerId, local(event.clientX, event.clientY));
      if (g?.kind === "pinch") {
        const [a, b] = [...touches.current.values()];
        apply(framePinch(g.start, midpoint(a, b), pinchFactor(g.start.distance, distance(a, b)), MARKUP_ZOOM, size()));
        return;
      }
    }
    if (g?.kind === "pan") {
      if (g.id !== event.pointerId) return;
      const now = local(event.clientX, event.clientY);
      const delta = { x: now.x - g.from.x, y: now.y - g.from.y };
      if (Math.hypot(delta.x, delta.y) > TAP_MOVE) g.moved = true;
      apply(framePan(g.view, delta, size()));
      return;
    }
    if (moveDrag(event)) return;
    // The mouse over a marking it can pick: the move cursor.
    if (event.pointerType === "mouse" && !event.buttons && active.current === null) {
      const over = (tool === "select" || tool === "text") && event.target === canvas.current && picks(pickAt(point(event), "mouse"));
      if (over) canvas.current.dataset.over = "";
      else delete canvas.current.dataset.over;
    }
    if (active.current === null || active.current !== event.pointerId) return;
    const all = () => samples(event).map((s): Point => toImage(s.clientX, s.clientY));
    if (erasing.current) return erase(all());
    const draft = draftRef.current;
    if (!draft) return;
    const p = point(event);
    // Every point the pen measured since the last event: smooth fast strokes.
    if (draft.type === "pen" || draft.type === "marker") setDraft({ ...draft, points: [...draft.points, ...all()] });
    else if (draft.type === "arrow" || draft.type === "rect" || draft.type === "ellipse") setDraft({ ...draft, to: p });
  }
  function onUp(event: React.PointerEvent<HTMLDivElement>) {
    notePenActivity(event);
    const g = gesture.current;
    if (touches.current.delete(event.pointerId) && g?.kind === "pinch") {
      if (touches.current.size >= 2) return startPinch();
      // Hardly zoomed is not zoomed; a finger left on the screen pans on.
      const settled = settleView(viewRef.current, MARKUP_ZOOM);
      apply(settled);
      const [rest] = [...touches.current.entries()];
      gesture.current = rest ? { kind: "pan", id: rest[0], from: rest[1], view: settled, moved: true } : null;
      return;
    }
    if (g?.kind === "pan") {
      if (g.id !== event.pointerId) return;
      gesture.current = null;
      if (!g.moved && event.type === "pointerup" && g.onImage && event.pointerType === "touch") fingerTap(event);
      return;
    }
    const d = endDrag(event, event.type === "pointercancel");
    if (d) {
      if (!d.moved && !d.handle && event.type === "pointerup") tapMark(d.index);
      return;
    }
    if (active.current === null || active.current !== event.pointerId) return;
    active.current = null;
    activePen.current = false;
    if (erasing.current) {
      erasing.current = false;
      endErase();
      return;
    }
    const draft = draftRef.current;
    if (!draft) return;
    const tiny =
      (draft.type === "arrow" || draft.type === "rect" || draft.type === "ellipse") &&
      Math.hypot(draft.to[0] - draft.from[0], draft.to[1] - draft.from[1]) < 3;
    if (!tiny) add(draft);
    setDraft(null);
  }
  // The handles of the frame: any pointer (a finger too, with pen-only
  // drawing) drags them; focused, the arrow keys move or resize.
  function handleDown(kind: Drag["kind"], event: React.PointerEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (current === null || drag.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    beginDrag(kind, current, event, true);
  }
  const handleEvents = (kind: Drag["kind"]) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => handleDown(kind, event),
    onPointerMove: (event: React.PointerEvent<HTMLButtonElement>) => {
      if (drag.current?.pointer !== event.pointerId) return;
      event.stopPropagation();
      moveDrag(event);
    },
    onPointerUp: (event: React.PointerEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      endDrag(event);
    },
    onPointerCancel: (event: React.PointerEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      endDrag(event, true);
    },
  });
  // The corner handle with the arrow keys: right and down larger.
  function resizeKey(event: React.KeyboardEvent<HTMLButtonElement>) {
    const by = arrow(event);
    if (!by || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    changeSelected((mark) => resizedShape(mark, shapeBounds(mark, unit, measure), by.dx, by.dy, unit), true);
  }
  // Zooming with the wheel, a trackpad and Safari's gesture events.
  useSubscription(() => {
    const box = stage.current;
    if (!ready || !box) return () => {};
    const at = (event: { clientX: number; clientY: number }) => {
      const rect = canvas.current?.getBoundingClientRect();
      return rect ? { x: event.clientX - rect.left, y: event.clientY - rect.top } : { x: 0, y: 0 };
    };
    const frame = () => ({ width: layoutRef.current.width, height: layoutRef.current.height });
    const show = (next: FrameView) => {
      viewRef.current = next;
      setView(next);
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        show(frameZoom(viewRef.current, at(event), wheelFactor(event.deltaY, event.deltaMode), MARKUP_ZOOM, frame()));
      } else if (viewRef.current.scale > 1) {
        event.preventDefault();
        show(wheelPan(viewRef.current, event.deltaX, event.deltaY, event.deltaMode, frame()));
      }
    };
    // Safari (trackpad on the Mac): `scale` counts from the gesture's start.
    // On iOS fingers are handled as pointers; the page itself never zooms.
    const coords = z.object({ clientX: z.number(), clientY: z.number() });
    let start: (FrameView & { mid: XY }) | null = null;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      const point = coords.safeParse(event).data;
      start = touches.current.size || !point ? null : { ...viewRef.current, mid: at(point) };
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      if (start) show(framePinch(start, start.mid, z.object({ scale: z.number() }).safeParse(event).data?.scale || 1, MARKUP_ZOOM, frame()));
    };
    const onGestureEnd = (event: Event) => {
      event.preventDefault();
      start = null;
    };
    // The Apple Pencil on the image (#548): its touches are cancelled, so
    // WebKit starts no Scribble, callout or text selection under it that
    // would take the touch over and cut the stroke (the text field keeps it).
    const penOnCanvas = (event: TouchEvent) => stylusTouch(event) && event.target === canvas.current;
    const onTouchStart = (event: TouchEvent) => {
      if (event.cancelable && penOnCanvas(event)) event.preventDefault();
    };
    const onTouchMove = (event: TouchEvent) => {
      if ((event.touches.length > 1 || penOnCanvas(event)) && event.cancelable) event.preventDefault();
    };
    // A finger lifted from the image: no click and no focus change after it,
    // which took the focus from the text field a tap had just opened (a new
    // text, or one edited again by a double-tap).
    const onTouchEnd = (event: TouchEvent) => {
      if (event.cancelable && event.target === canvas.current) event.preventDefault();
    };
    const options = { passive: false } as const;
    box.addEventListener("wheel", onWheel, options);
    box.addEventListener("gesturestart", onGestureStart, options);
    box.addEventListener("gesturechange", onGestureChange, options);
    box.addEventListener("gestureend", onGestureEnd, options);
    box.addEventListener("touchstart", onTouchStart, options);
    box.addEventListener("touchmove", onTouchMove, options);
    box.addEventListener("touchend", onTouchEnd, options);
    return () => {
      box.removeEventListener("touchend", onTouchEnd);
      box.removeEventListener("touchstart", onTouchStart);
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("gesturestart", onGestureStart);
      box.removeEventListener("gesturechange", onGestureChange);
      box.removeEventListener("gestureend", onGestureEnd);
      box.removeEventListener("touchmove", onTouchMove);
    };
  }, [ready]);
  const zoomBy = (direction: 1 | -1) => apply(stepView(viewRef.current, direction, size()));
  const fitView = () => apply(clampView(FRAME_VIEW, size()));
  function undo() {
    setSelected(null);
    setHistory(undoChange);
  }
  function redo() {
    setSelected(null);
    setHistory(redoChange);
  }
  function clearAll() {
    setSelected(null);
    setHistory((h) => recordChange(h, []));
  }
  useWindowListener("keydown", (event) => {
    if (typingRef.current) return;
    if ((event.metaKey || event.ctrlKey) && shortcutLetter(event) === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = elementOf(event.target);
    // + / − / 0: zoom in, out and fit (not while typing in a field).
    if (target?.closest?.("input, textarea, [contenteditable=true]")) return;
    // The selected marking: the arrow keys move it, Delete removes it
    // (not while a tool button or the dialog's buttons have the focus).
    if (current !== null && !target?.closest?.(".annotator-tools, .modal-actions")) {
      const by = arrow(event);
      if (by) {
        event.preventDefault();
        changeSelected((mark) => movedShape(mark, by.dx, by.dy), true);
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        const index = current;
        const focusHere = !!target?.closest?.(".annotator-canvas");
        removeSelected();
        // From a marking or a handle: the focus stays among the markings.
        if (focusHere)
          setTimeout(() => (markButtons.current.get(index) ?? markButtons.current.get(index - 1))?.focus({ preventScroll: true }), 0);
        return;
      }
    }
    if (event.key === "+" || event.key === "=") zoomBy(1);
    else if (event.key === "-" || event.key === "−") zoomBy(-1);
    else if (event.key === "0") fitView();
    else return;
    event.preventDefault();
  });
  // Esc lets go of the text being typed, then of the selected marking; only
  // then it closes the dialog.
  function escape(event: KeyboardEvent) {
    if (typingRef.current) {
      event.preventDefault();
      cancelText();
      return;
    }
    if (current === null) return;
    event.preventDefault();
    const index = current;
    // A handle with the focus goes with the frame: the marking keeps it.
    const focusHere = !!document.activeElement?.closest(".annotator-handle");
    setSelected(null);
    if (focusHere) markButtons.current.get(index)?.focus({ preventScroll: true });
  }

  async function save() {
    const img = image.current;
    if (!img) return;
    setBusy(true);
    setError("");
    const work = async () => {
      try {
        const out = document.createElement("canvas");
        out.width = img.naturalWidth;
        out.height = img.naturalHeight;
        const ctx = out.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        drawMarks(ctx, marks, unit);
        // Photos stay JPEG (small), everything else PNG (sharp edges).
        const type = /\.(jpe?g|webp|heic)(\?|$)/i.test(base) ? "image/jpeg" : "image/png";
        const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, type, 0.9));
        if (!blob) {
          setError(t("Das Bild konnte nicht gespeichert werden. Versuche es noch einmal.", "The image could not be saved. Try again."));
          return;
        }
        if (!currentImage()) return;
        await onSave({ blob, shapes: marks.length ? JSON.stringify(marks) : "", original: base });
        if (currentImage()) onClose();
      } catch (e) {
        if (!currentImage()) return;
        const changed = t("Das Bild wurde inzwischen geändert. Bitte erneut öffnen.", "The image was changed in the meantime. Please open it again.");
        const refused = t("Die Anmerkungen konnten nicht gespeichert werden.", "The annotations could not be saved.");
        setError(e instanceof Error && (e.message === changed || e.message === refused) ? e.message : documentError(e, src, base));
      }
    };
    await work().finally(() => {
      setBusy(false);
    });
  }

  // A single key in a title, where keyboard hints are shown.
  const plainKey = (key: string) => (keyHints.visible ? ` (${key})` : "");
  const scale = pixelScale(view, layout.fit);
  // Where the text being typed sits on the canvas (it follows the view), in
  // the size it is drawn in.
  const editedMark = typing?.index !== null && typing?.index !== undefined ? marks[typing.index] : null;
  const typingLook =
    editedMark?.type === "text" ? { color: editedMark.color, size: textSize(editedMark, unit) } : { color, size: textSize({ type: "text", color, width, at: [0, 0], text: "" }, unit) };
  const textStyle = (at: Point): React.CSSProperties => {
    const p = imageToScreen(view, layout.fit, { x: at[0], y: at[1] });
    const fontSize = Math.max(8, typingLook.size * scale);
    // The field's border and padding lie around the text, which stays where it is drawn.
    return { left: p.x - 7, top: p.y - 3 - (fontSize * (TEXT_LINE - 1)) / 2, fontSize, lineHeight: TEXT_LINE, color: typingLook.color };
  };
  // A box of the image on the canvas, kept within it (nothing sticks out of
  // the zoomed image into the dialog).
  const within = (b: { left: number; top: number; width: number; height: number }) => {
    const left = Math.max(0, Math.min(layout.width, b.left)),
      top = Math.max(0, Math.min(layout.height, b.top));
    const right = Math.max(left, Math.min(layout.width, b.left + b.width)),
      bottom = Math.max(top, Math.min(layout.height, b.top + b.height));
    return { left, top, width: right - left, height: bottom - top };
  };
  const clampX = (x: number, margin: number) => Math.max(margin, Math.min(layout.width - margin, x));
  const clampY = (y: number, margin: number) => Math.max(margin, Math.min(layout.height - margin, y));
  const tools: [Tool, string, React.ReactNode][] = [
    ["select", t("Auswählen", "Select"), <Cursor key="s" size={18} />],
    ["pen", t("Stift", "Pen"), <PencilSimple key="p" size={18} />],
    ["marker", t("Textmarker", "Highlighter"), <HighlighterCircle key="m" size={18} />],
    ["arrow", t("Pfeil", "Arrow"), <ArrowUpRight key="a" size={18} />],
    ["rect", t("Rechteck", "Rectangle"), <Square key="r" size={18} />],
    ["ellipse", t("Kreis", "Circle"), <Circle key="e" size={18} />],
    ["text", t("Text", "Text"), <TextT key="t" size={18} />],
    ["eraser", t("Radierer", "Eraser"), <Eraser key="x" size={18} />],
  ];
  const kindName = (mark: Shape) =>
    mark.type === "text" ? t(`Text „${mark.text}“`, `Text “${mark.text}”`) : (tools.find(([id]) => id === mark.type)?.[1] ?? mark.type);
  // The frame of the selected marking and its handles.
  function frame(index: number) {
    const mark = marks[index];
    const box = shapeBounds(mark, unit, measure);
    const on = boxOnScreen(view, layout.fit, box);
    const pad = halfLine(mark, unit) * scale + 4;
    const w = Math.max(FRAME_MIN, on.width + pad * 2),
      h = Math.max(FRAME_MIN, on.height + pad * 2);
    const outline = { left: on.left + on.width / 2 - w / 2, top: on.top + on.height / 2 - h / 2, width: w, height: h };
    const right = outline.left + outline.width,
      bottom = outline.top + outline.height;
    // The move handle sits left of the frame – right of it where the image
    // leaves no room on the left (it would cover a small marking there).
    const moveRight = outline.left < MOVE_ROOM && right + MOVE_ROOM <= layout.width;
    return (
      <>
        <div className="annotator-frame absolute [box-shadow:theme(--annotator-frame-shadow)] pointer-events-none" aria-hidden="true" style={within(outline)} />
        <button
          type="button"
          className="annotator-handle annotator-handle-move"
          aria-label={t("Markierung verschieben (Pfeiltasten)", "Move marking (arrow keys)")}
          title={t("Verschieben", "Move")}
          data-side={moveRight ? "right" : undefined}
          style={{ left: moveRight ? clampX(right, 16) : clampX(outline.left, MOVE_ROOM), top: clampY(outline.top + outline.height / 2, 16) }}
          {...handleEvents("move")}
        >
          <ArrowsOutCardinal size={16} weight="bold" aria-hidden="true" />
        </button>
        {resizable(mark) && (
          <button
            type="button"
            className="annotator-handle annotator-handle-size"
            aria-label={mark.type === "text" ? t("Textgröße ändern (Pfeiltasten)", "Resize text (arrow keys)") : t("Größe ändern (Pfeiltasten)", "Resize (arrow keys)")}
            title={t("Größe ändern", "Resize")}
            style={{ left: clampX(right, 16), top: clampY(bottom, 16) }}
            onKeyDown={resizeKey}
            {...handleEvents("size")}
          >
            <ArrowsOutSimple size={14} weight="bold" aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="annotator-handle annotator-handle-delete"
          aria-label={t("Markierung löschen", "Delete marking")}
          title={t("Löschen", "Delete") + keyHints.suffix("Delete")}
          style={{ left: clampX(right, 16), top: clampY(outline.top, 16) }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            removeSelected();
            // From the keyboard: the focus stays among the markings.
            if (event.detail === 0) setTimeout(() => (markButtons.current.get(index) ?? markButtons.current.get(index - 1))?.focus({ preventScroll: true }), 0);
          }}
        >
          <X size={14} weight="bold" aria-hidden="true" />
        </button>
      </>
    );
  }
  const markControls: React.ReactNode[] = [];
  if (layout.width > 0) {
    for (const [i, mark] of marks.entries()) {
      if (i === editing) continue;
      markControls.push(
        <Fragment key={i}>
          <button
            type="button"
            ref={(el) => {
              if (el) markButtons.current.set(i, el);
              else markButtons.current.delete(i);
            }}
            className="annotator-mark absolute p-[0] pointer-events-none"
            aria-label={t(`${kindName(mark)} (Markierung ${i + 1} von ${marks.length})`, `${kindName(mark)} (marking ${i + 1} of ${marks.length})`)}
            aria-pressed={current === i}
            aria-describedby={keysHint}
            style={within(boxOnScreen(view, layout.fit, shapeBounds(mark, unit, measure)))}
            onFocus={() => {
              if (current !== i) setSelected(i);
            }}
            onClick={() => {
              setSelected(i);
              if (mark.type === "text") editText(i);
            }}
          />
          {current === i && frame(i)}
        </Fragment>
      );
    }
  }
  return (
    <Modal sheet={false} open wide title={t("Bild markieren", "Mark up image")} onClose={onClose} onEscapeKeyDown={escape}>
      <div className="annotator" inert={busy}>
        <div className="annotator-tools" role="toolbar" aria-label={t("Werkzeuge", "Tools")}>
          <div role="radiogroup" aria-label={t("Werkzeug", "Tool")}>
            {tools.map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={tool === id}
                aria-label={label}
                title={label}
                className={tool === id ? "active" : ""}
                onClick={() => choose(id)}
              >
                {icon}
              </button>
            ))}
          </div>
          <div role="radiogroup" aria-label={t("Farbe", "Colour")}>
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={t(`Farbe ${c}`, `Colour ${c}`)}
                className={`annotator-color${color === c ? " active" : ""}`}
                style={{ "--swatch": c } }
                onClick={() => pickColor(c)}
              />
            ))}
          </div>
          <div role="radiogroup" aria-label={t("Strichstärke", "Line width")}>
            {WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={width === w}
                aria-label={t(`Strichstärke ${w}`, `Line width ${w}`)}
                className={width === w ? "active" : ""}
                onClick={() => pickWidth(w)}
              >
                <span className="annotator-width block w-fixed-18 rounded-[theme(--spacing-fixed-4)] [background:currentColor]" style={{ height: w * 2 + 1 }} />
              </button>
            ))}
          </div>
          <div>
            <button type="button" aria-label={t("Rückgängig", "Undo")} title={t("Rückgängig", "Undo") + keyHints.suffix("Mod+Z")} disabled={!canUndo(history)} onClick={undo}>
              <ArrowArcLeft size={18} />
            </button>
            <button type="button" aria-label={t("Wiederholen", "Redo")} title={t("Wiederholen", "Redo") + keyHints.suffix("Mod+Shift+Z")} disabled={!history.future.length} onClick={redo}>
              <ArrowArcRight size={18} />
            </button>
            <button
              type="button"
              aria-label={t("Alle Markierungen entfernen", "Remove all markings")}
              title={t("Alle Markierungen entfernen", "Remove all markings")}
              disabled={!marks.length}
              onClick={clearAll}
            >
              <Trash size={18} />
            </button>
          </div>
          <div className="annotator-zoom" role="group" aria-label={t("Zoom", "Zoom")}>
            <button
              type="button"
              aria-label={t("Verkleinern", "Zoom out")}
              title={t("Verkleinern", "Zoom out") + plainKey("−")}
              disabled={view.scale <= MARKUP_ZOOM.min}
              onClick={() => zoomBy(-1)}
            >
              <MagnifyingGlassMinus size={18} />
            </button>
            <span className="annotator-zoom-value min-w-fixed-46 text-center [font-size:var(--text-sm)] text-secondary-text [font-variant-numeric:tabular-nums]" role="status" aria-label={t("Zoomstufe", "Zoom level")}>
              {Math.round(view.scale * 100)} %
            </span>
            <button
              type="button"
              aria-label={t("Vergrößern", "Zoom in")}
              title={t("Vergrößern", "Zoom in") + plainKey("+")}
              disabled={view.scale >= MARKUP_ZOOM.max}
              onClick={() => zoomBy(1)}
            >
              <MagnifyingGlassPlus size={18} />
            </button>
            <button
              type="button"
              className="annotator-fit"
              title={t("Ganzes Bild zeigen", "Show the whole image") + plainKey("0")}
              disabled={view.scale === 1 && !view.pan.x && !view.pan.y}
              onClick={fitView}
            >
              {t("Einpassen", "Fit")}
            </button>
          </div>
        </div>
        <div ref={stage} className="annotator-stage display-grid place-items-center p-fixed-8 rounded-[theme(--spacing-fixed-10)] [background:var(--surface)] overflow-auto touch-none overscroll-contain [user-select:none]" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          {failed ? (
            <p role="alert" className="field-error">
              {t("Das Bild konnte nicht geladen werden.", "The image could not be loaded.")}
            </p>
          ) : (
            <div className="annotator-canvas">
              <canvas
                ref={canvas}
                aria-label={t("Bild zum Markieren", "Image to mark up")}
                data-tool={tool}
                data-zoomed={view.scale > 1 ? "" : undefined}
              />
              {/* Each marking: a button over it for the keyboard (Tab goes
                  from one to the next, focus selects it); the pointer picks
                  markings on the canvas. */}
              {markControls}
              {typing && (
                <input
                  autoFocus
                  className="annotator-text absolute min-w-fixed-140 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-6)] [line-height:1.3]"
                  data-light={typingLook.color === "#ffffff" ? "" : undefined}
                  aria-label={t("Text auf dem Bild", "Text on the image")}
                  style={textStyle(typing.at)}
                  value={typing.text}
                  maxLength={200}
                  onChange={(e) => setTyping({ ...typing, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitText(true);
                  }}
                  onBlur={() => commitText()}
                />
              )}
            </div>
          )}
          <p id={keysHint} className="sr-only">
            {t(
              "Pfeiltasten verschieben, Umschalt für größere Schritte, Entf löscht, Eingabe bearbeitet einen Text, Esc hebt die Auswahl auf.",
              "Arrow keys move, Shift for bigger steps, Delete removes, Enter edits a text, Esc deselects.",
            )}
          </p>
        </div>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={!ready || busy} onClick={save}>
            {busy ? t("Wird gespeichert …", "Saving …") : t("Speichern", "Save")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
