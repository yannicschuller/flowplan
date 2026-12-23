"use client";
// A drawing block in a document: an ink canvas over the full width with
// blank, lined or grid paper and a height that can be dragged. The ink is
// stored per block in page_ink (modules/notebooks/page-ink-store.ts) with its own
// versions; saves merge with what collaborators drew at the same time.
// An existing block is drawn on only after "Zeichnen" – with the pen, a
// finger or the mouse alike (#322): until then it is a picture in the text
// that the pen scrolls like a finger. A new block starts drawing at once.
// Entered with a pen or finger, a touch shield (touch-shield.tsx) keeps the
// resting hand from the rest of the app until Done (#311). Beside
// "Zeichnen", a "…" menu deletes, duplicates and moves the block – the
// block handle is out of reach on a tablet (#322). A new block comes into
// view with its toolbar (#440). While drawing, no touch on the block
// scrolls the page – not the palm resting on it while the pen draws (#441),
// not a finger, not on its toolbar or frame; two fingers on the surface do
// (ink-layer.tsx holdPage). Loaded with the first block.
import { useCallback, useEffectEvent, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isFunction, isNumber } from "@tiptap/core";
import { useEventListener, useTimeout } from "@/modules/ui/ui/browser-effects";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { NodeViewProps } from "@tiptap/react";
import { Selection } from "@tiptap/pm/state";
import { ArrowCounterClockwise, ArrowDown, ArrowUp, Check, CopySimple, DotsThree, PencilSimple, Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { api, reportError } from "@/modules/ui/ui/ui";
import { BlockMenu, type BlockMenuClose, type BlockMenuItem } from "@/modules/ui/ui/block-menu";
import { layerHost } from "@/modules/ui/ui/layer-host";
import { applyBlockChange } from "@/modules/editor-kit/block-shortcuts";
import { drawBlockChange, drawBlockMoves, revealOffset, takeHeightTip, HEIGHT_TIP_MS, type DrawBlockAction } from "@/modules/notebooks/draw-block-actions";
import { popoverArea } from "@/modules/ui/ui/keyboard-area";
import { InkLayer } from "./ink-layer";
import { InkToolbar } from "./ink-toolbar";
import { useInkEditor, useInkShortcuts } from "./use-ink-editor";
import { useEditorEditable } from "@/modules/editor-kit/ui/editor-editable";
import { surfaceUrl, useSurfaceSync } from "./use-surface-sync";
import { convertSelection } from "./convert";
import type { InkAiInsert } from "./ai-convert";
import { diagramBlock, insertBelowNode, plainTextBlocks } from "@/modules/editor-kit/picture-insert";
import { beginUndoStep } from "@/modules/editor-kit/node-target";
import { InkTouchShield } from "./touch-shield";
import { scrollerOf, scrollPageBy } from "./page-scroll";
import { PaperSvg } from "../paper";
import { STROKE_ERASER_RADIUS } from "@/modules/notebooks/ink/eraser";
import { emptyInk, parseInk, type InkDoc } from "@/modules/shared/ink/model";
import { recognitionAvailable } from "@/modules/notebooks/ink/recognition";
import { isHovering, stylusTouch } from "@/modules/notebooks/stylus";
import { penTapsWithoutScribble, trackPenHover } from "./pen-hover";
import { blockPaperLayout } from "@/modules/shared/notebook-paper";
import { DRAW_BLOCK_HEIGHTS, DRAW_BLOCK_PAPERS, DRAW_BLOCK_WIDTH, drawBlockFrom, drawBlockHeight, drawBlockId, drawBlockPaper, newDrawBlockId, type DrawBlockPaper } from "@/modules/document-model/draw-block-node";
import type { DrawBlockOptions } from "@/modules/notebooks/ui/ink/draw-block-options";
import { takeDrawingStart } from "@/modules/ui/ui/ink/drawing-start";

const coarse = () => isFunction(globalThis.matchMedia) && matchMedia("(pointer: coarse)").matches;
// The document's text gives up the focus and its DOM selection (a caret
// left in a paragraph is where Scribble writes, even without the focus).
function releaseText(text: HTMLElement) {
  const active = document.activeElement;
  if (active instanceof HTMLElement && (active === text || (text.contains(active) && active.isContentEditable))) active.blur();
  const selection = window.getSelection();
  if (selection?.rangeCount && text.contains(selection.anchorNode)) selection.removeAllRanges();
}
const onInkUi = (target: EventTarget | null) => target instanceof Element && !!target.closest(".ink-ui");
// The block and its toolbar (above it while drawing) into view (#440): the
// part of the screen the person sees, inside the scrolling pane, without
// the bars, the on-screen keyboard and the safe areas (popoverArea).
function revealBlock(block: HTMLElement) {
  const box = { top: Infinity, bottom: -Infinity };
  for (const el of [block, ...block.querySelectorAll<HTMLElement>(".ink-toolbar")]) {
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    box.top = Math.min(box.top, r.top);
    box.bottom = Math.max(box.bottom, r.bottom);
  }
  if (box.top === Infinity) return;
  const scroller = scrollerOf(block);
  const area = popoverArea();
  if (scroller !== document.scrollingElement && scroller !== document.documentElement) {
    const pane = scroller.getBoundingClientRect();
    area.top = Math.max(area.top, pane.top);
    area.bottom = Math.min(area.bottom, pane.bottom);
  }
  const by = revealOffset(box, area);
  scrollPageBy(scroller, by);
}
// How long a new block keeps coming into view: the on-screen keyboard goes
// with the text's focus and the window grows a moment later (the Android
// app resizes its web view on keyboardDidHide).
const REVEAL_MS = 1500;

export default function DrawBlockEditor({ node, editor: doc, extension, updateAttributes, getPos }: NodeViewProps) {
  const t = useT();
  const options: DrawBlockOptions = extension.options;
  const pageId = options.pageId;
  const rowId = options.rowId || undefined;
  const id = drawBlockId(node.attrs.id);
  const paper = drawBlockPaper(node.attrs.paper);
  const from = drawBlockFrom(node.attrs.from);
  const [height, setHeight] = useState(drawBlockHeight(node.attrs.height));
  const [sourceHeight, setSourceHeight] = useState(() => node.attrs.height);
  const [resizing, setResizing] = useState(false);
  if (!Object.is(sourceHeight, node.attrs.height)) {
    setSourceHeight(() => node.attrs.height);
    if (!resizing) setHeight(drawBlockHeight(node.attrs.height));
  }
  const size = useMemo(() => ({ width: DRAW_BLOCK_WIDTH, height }), [height]);
  const [loaded, setLoaded] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [active, setActive] = useState(false);
  const [tip, setTip] = useState(false);
  // Entered by pen or touch (or, without a pointer, on a touch device):
  // the shield covers the rest of the app. Mouse users click outside to leave.
  const [shielded, setShielded] = useState(false);
  const [notice, setNotice] = useState("");
  // Live: reading mode switches the document without drawing this again.
  const editable = useEditorEditable(doc) && options.enabled;
  const ink = useInkEditor(emptyInk(), { active: active && canEdit });
  useInkShortcuts(ink, active && canEdit);
  const writable = editable && canEdit && !!id;
  const syncOptions = useMemo(
    () => ({
      pageId,
      editor: ink,
      canEdit: writable,
      sizeOf: () => size,
      surfaces: id ? [id] : [],
      rowId,
      poll: 8000,
      onConflict: () => setNotice(t("Jemand hat gleichzeitig gezeichnet; beides ist erhalten.", "Someone drew at the same time; both are kept.")),
    }),
    [pageId, ink, writable, size, id, rowId, t],
  );
  const sync = useSurfaceSync(syncOptions);
  const [copied, setCopied] = useState(false);
  const { reset } = ink;
  const { prime } = sync;

  const sourceRef = useLiveRef({ from, rowId });
  const load = useCallback((signal: AbortSignal) => {
    if (!id || !pageId || !sourceRef.current) return Promise.resolve(undefined);
    const { from, rowId } = sourceRef.current;
    const url = surfaceUrl(pageId, id, rowId) + (from ? `&from=${encodeURIComponent(from)}` : "");
    return api<{ doc: InkDoc; version: number; canEdit: boolean; copied?: boolean; taken?: boolean }>(url, undefined, {}, signal);
  }, [id, pageId, sourceRef]);
  useAbortableTask(load, {
    onSuccess(state) {
      if (!id || !pageId) return;
      if (!state) {
        setLoaded(true);
        return;
      }
      // The id belongs to another record's drawing (a duplicate, a
      // template): this block takes an id of its own and starts with a
      // copy of that ink (#812).
      if (state.taken && state.canEdit && doc.isEditable && options.enabled) {
        updateAttributes({ id: newDrawBlockId(), from: `${pageId}/${id}` });
        return;
      }
      const items = parseInk(state.doc).pages[id] || [];
      const start = emptyInk();
      if (items.length) start.pages[id] = items;
      reset(start);
      // A copy saves the ink it starts with as its own.
      setCopied(!!state.copied);
      prime(id, state.version, state.copied ? [] : start.pages[id]);
      setCanEdit(state.canEdit);
      setLoaded(true);
    },
    onError: () => setLoaded(true),
  });

  // The block belongs to this page once its ink is here.
  const settled = useRef(false);
  const ready = !copied || sync.status === "saved";
  const settle = useEffectEvent(() => {
    if (settled.current || (copied && sync.known(id) === 0)) return;
    settled.current = true;
    if (node.attrs.page !== pageId || node.attrs.from) updateAttributes({ page: pageId, from: "" });
  });

  // Activation: only "Zeichnen" (#322) – editing is intentional; leaving
  // with a click outside or Done.
  const root = useRef<HTMLDivElement>(null);
  const drawingFocusFrame = useRef(0);
  const stopResize = useRef<(() => void) | null>(null);
  const attachBlock = (block: HTMLDivElement | null) => {
    root.current = block;
    return () => {
      root.current = null;
      cancelAnimationFrame(drawingFocusFrame.current);
      stopResize.current?.();
    };
  };
  const position = () => {
    const at = isFunction(getPos) ? getPos() : undefined;
    return isNumber(at) ? at : null;
  };
  const activate = useCallback((shield: boolean) => {
      if (!writable) return;
      setActive(true);
      setShielded(shield);
      // No caret in the text while the pen draws: iPadOS Scribble would turn
      // the handwriting into text there (#311).
      releaseText(doc.view.dom);
      // Keys (undo, delete) go to the drawing, not the text around it.
      drawingFocusFrame.current = requestAnimationFrame(() => {
        if (!root.current?.isConnected) return;
        releaseText(doc.view.dom);
        root.current.focus({ preventScroll: true });
      });
    }, [writable, doc]);
  // Place the caret below the block. Escape must focus the view immediately:
  // Tiptap's focus command waits a frame and loses keys typed in between.
  // Leave focus to the next tap on touch screens to avoid opening the keyboard.
  const finish = (focusText = false) => {
    cancelAnimationFrame(drawingFocusFrame.current);
    setActive(false);
    setTip(false);
    setShielded(false);
    ink.setSelection(null);
    sync.flush().catch((cause) => reportError(cause));
    const block = root.current;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && block?.contains(focused)) focused.blur();
    if (doc.isDestroyed || !doc.isEditable) return;
    const at = position();
    if (at === null) return;
    try {
      const $after = doc.state.doc.resolve(Math.min(at + node.nodeSize, doc.state.doc.content.size));
      const selection = Selection.findFrom($after, 1, true) ?? Selection.findFrom($after, -1, true);
      if (!selection) return;
      doc.view.dispatch(doc.state.tr.setSelection(selection).setMeta("addToHistory", false));
      if (focusText) doc.view.focus();
    } catch {}
  };
  // A block just inserted from the slash menu starts in drawing mode. The
  // first one on this device shows for a few seconds, at its top (the hand
  // covers the bottom), where its height is changed after Done (#324).
  const revealUntil = useRef(0);
  useSubscription(() => {
    if (!loaded || !writable || !id) return () => {};
    if (ready) settle();
    if (!takeDrawingStart(id)) return () => {};
    revealUntil.current = Date.now() + REVEAL_MS;
    activate(coarse());
    if (takeHeightTip(() => window.localStorage)) setTip(true);
    return () => {
      revealUntil.current = 0;
    };
  }, [loaded, writable, id, activate, ready]);
  useTimeout(() => setTip(false), tip ? HEIGHT_TIP_MS : null);
  // The new block comes into view with its toolbar (#440) – again while the
  // keyboard goes and the window grows, until the person touches, scrolls
  // or types.
  useSubscription(() => {
    const block = root.current;
    if (!active || !block || revealUntil.current < Date.now()) return () => {};
    let frame = 0;
    const reveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (Date.now() > revealUntil.current || !block.isConnected) return stop();
        revealBlock(block);
      });
    };
    const resized = new ResizeObserver(reveal);
    const stop = () => {
      revealUntil.current = 0;
      detach();
    };
    const detach = () => {
      window.clearTimeout(timer);
      resized.disconnect();
      window.removeEventListener("resize", reveal);
      window.visualViewport?.removeEventListener("resize", reveal);
      for (const type of ["pointerdown", "wheel", "keydown"]) window.removeEventListener(type, stop, true);
    };
    const timer = window.setTimeout(stop, Math.max(0, revealUntil.current - Date.now()));
    resized.observe(block);
    window.addEventListener("resize", reveal);
    window.visualViewport?.addEventListener("resize", reveal);
    for (const type of ["pointerdown", "wheel", "keydown"]) window.addEventListener(type, stop, true);
    reveal();
    return () => {
      cancelAnimationFrame(frame);
      detach();
    };
  }, [active]);
  // Stylus touches on the canvas of the block being drawn on never start
  // Scribble, the long-press callout or a text selection. Native and not
  // passive: React's are. The floating text box and bars on the canvas
  // (.ink-ui) keep their taps. Not drawing, the pen scrolls (#322).
  const surfaceRef = useRef<HTMLDivElement>(null);
  useSubscription(() => {
    const surface = surfaceRef.current;
    if (!loaded || !surface || !writable || !active) return () => {};
    const touch = (event: TouchEvent) => {
      if (event.cancelable && stylusTouch(event) && !onInkUi(event.target)) event.preventDefault();
    };
    const pointer = (event: PointerEvent) => {
      if (event.pointerType === "pen" && !onInkUi(event.target)) event.preventDefault();
    };
    surface.addEventListener("touchstart", touch, { passive: false });
    surface.addEventListener("pointerdown", pointer);
    return () => {
      surface.removeEventListener("touchstart", touch);
      surface.removeEventListener("pointerdown", pointer);
    };
  }, [writable, loaded, active]);
  // No part of the block being drawn on scrolls the page under a touch:
  // besides touch-action (app/globals.css), its drags are cancelled –
  // also those of a touch that began before drawing did, whose
  // touch-action was taken at its start. Not passive (React's are);
  // taps stay. Menus that scroll inside keep their drags.
  useSubscription(() => {
    const block = root.current;
    if (!block || !writable || !active) return () => {};
    const move = (event: TouchEvent) => {
      if (!event.cancelable || (event.target instanceof Element && event.target.closest(".ink-menu, .fp-select-list"))) return;
      event.preventDefault();
    };
    block.addEventListener("touchmove", move, { passive: false });
    return () => block.removeEventListener("touchmove", move);
  }, [writable, active]);
  // The hovering Pencil (#315): its controls light up under it, pen taps on
  // them feed no Scribble, and a dot shows where it would draw.
  const activeRef = useLiveRef(active);
  useSubscription(() => {
    const block = root.current;
    if (!block || !writable) return () => {};
    const stops = [trackPenHover(block), penTapsWithoutScribble(block, (target) => !activeRef.current && !!target.closest(".ink-block-surface"))];
    return () => stops.forEach((stop) => stop());
  }, [writable, activeRef]);
  const inkRef = useLiveRef(ink);
  const dotRef = useRef<HTMLDivElement>(null);
  useSubscription(() => {
    const surface = surfaceRef.current,
      dot = dotRef.current;
    if (!loaded || !surface || !dot || !writable || !active) return () => {};
    const hide = () => dot.classList.remove("is-shown");
    const move = (event: PointerEvent) => {
      if (!inkRef.current || !isHovering(event) || onInkUi(event.target)) return hide();
      const box = surface.getBoundingClientRect();
      const { tool, style, eraserMode, eraserSize } = inkRef.current;
      // The eraser's ring is as wide as what it takes (#315): the partial
      // eraser's size, the whole-stroke kinds' fixed radius (screen pixels,
      // as in ink-layer.tsx).
      const radius = eraserMode === "partial" ? eraserSize : STROKE_ERASER_RADIUS;
      dot.style.setProperty("--dot-size", `${radius * 2}px`);
      dot.style.setProperty("--dot-x", `${event.clientX - box.left}px`);
      dot.style.setProperty("--dot-y", `${event.clientY - box.top}px`);
      dot.style.setProperty("--dot-color", tool === "pen" || tool === "highlighter" || tool === "shape" || tool === "text" ? style.color : "var(--secondary)");
      dot.dataset.tool = tool;
      dot.classList.add("is-shown");
    };
    surface.addEventListener("pointerover", move);
    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerdown", hide, true);
    surface.addEventListener("pointerleave", hide);
    return () => {
      hide();
      surface.removeEventListener("pointerover", move);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerdown", hide, true);
      surface.removeEventListener("pointerleave", hide);
    };
  }, [writable, loaded, active, inkRef]);
  useEventListener(active ? globalThis.document : null, "pointerdown", (event) => {
    if (!active) return;
    const target = event.target;
    if (target instanceof Node && root.current?.contains(target)) return;
    if (target instanceof Element && target.closest(".ink-menu, .modal, .ink-shield, .fp-select-list")) return;
    if (event.pointerType !== "mouse" && document.querySelector(".ink-shield")) return;
    finish();
  }, true);
  useEventListener(active ? globalThis.window : null, "keydown", (event) => {
    if (!active || event.key !== "Escape" || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest(".ink-menu, .modal")) return;
    if (document.querySelector(".modal")) return;
    event.preventDefault();
    finish(true);
  });

  // Height: drag the handle (or arrow keys on it).
  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!writable) return;
    event.preventDefault();
    const surface = root.current?.querySelector<HTMLElement>(".ink-block-surface");
    const scale = (surface?.clientWidth || DRAW_BLOCK_WIDTH) / DRAW_BLOCK_WIDTH;
    const startY = event.clientY,
      startHeight = height;
    stopResize.current?.();
    setResizing(true);
    const move = (e: PointerEvent) => setHeight(drawBlockHeight(startHeight + (e.clientY - startY) / (scale || 1)));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      stopResize.current = null;
    };
    const up = (e: PointerEvent) => {
      stop();
      setResizing(false);
      updateAttributes({ height: drawBlockHeight(startHeight + (e.clientY - startY) / (scale || 1)) });
    };
    stopResize.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const resizeKey = (event: React.KeyboardEvent) => {
    if (!writable || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const next = drawBlockHeight(height + (event.key === "ArrowDown" ? 40 : -40));
    setHeight(next);
    updateAttributes({ height: next });
  };

  // The "…" menu beside "Zeichnen" (#322): the block's own way to be
  // deleted, duplicated and moved where its handle is out of reach.
  const [menu, setMenu] = useState<{ anchor: DOMRect; owner: HTMLButtonElement } | null>(null);
  if (menu && (active || !writable)) setMenu(null);
  const blockAction = (action: DrawBlockAction) => {
    const at = position();
    if (at === null || !doc.isEditable) return;
    const tr = drawBlockChange(doc.state, at, action);
    if (!tr) return;
    applyBlockChange(doc, tr);
    // The move redraws the block. Restore keyboard focus to "…" only if
    // the user hasn't already focused another control, such as the resize handle.
    if (action === "up" || action === "down")
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        document.querySelector<HTMLElement>(`[data-ink-block="${CSS.escape(id)}"] .ink-block-more`)?.focus({ preventScroll: true });
      });
  };
  const menuItems = (): BlockMenuItem[] => {
    const at = position();
    const moves = at === null ? { up: false, down: false } : drawBlockMoves(doc.state, at);
    return [
      { icon: <ArrowUp />, label: t("Nach oben", "Move up"), disabled: !moves.up, run: () => blockAction("up") },
      { icon: <ArrowDown />, label: t("Nach unten", "Move down"), disabled: !moves.down, run: () => blockAction("down") },
      { icon: <CopySimple />, label: t("Duplizieren", "Duplicate"), run: () => blockAction("duplicate") },
      {
        icon: <ArrowCounterClockwise />,
        label: t("Höhe zurücksetzen", "Reset height"),
        disabled: height === DRAW_BLOCK_HEIGHTS.default,
        run: () => {
          setHeight(DRAW_BLOCK_HEIGHTS.default);
          updateAttributes({ height: DRAW_BLOCK_HEIGHTS.default });
        },
      },
      "separator",
      { icon: <Trash />, label: t("Löschen", "Delete"), danger: true, run: () => blockAction("delete") },
    ];
  };
  const closeMenu = (reason?: BlockMenuClose) => {
    setMenu(null);
    if (reason === "escape") menu?.owner.focus({ preventScroll: true });
  };

  // Convert to text: a paragraph below the block.
  const [canRecognize] = useState(recognitionAvailable);
  const convert = async () => {
    const result = await convertSelection(ink, size, (text) => {
      const at = position();
      if (at === null) return;
      const paragraphs = text
        .split(/\n+/)
        .filter((line) => line.trim())
        .map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] }));
      doc.chain().insertContentAt(at + node.nodeSize, paragraphs).run();
    });
    if (result === "empty") setNotice(t("In der Auswahl wurde kein Text erkannt.", "No text was recognised in the selection."));
    if (result === "failed") setNotice(t("Die Handschrift konnte nicht erkannt werden.", "The handwriting could not be recognised."));
  };

  // An answer of the AI about the selection (#1536): a diagram as a diagram
  // block, text as paragraphs, below the drawing.
  const aiInsert: InkAiInsert = {
    label: t("Unter der Zeichnung einfügen", "Insert below the drawing"),
    text: true,
    run: (answer) => {
      if (doc.isDestroyed || !doc.isEditable) return t("Das Dokument kann nicht bearbeitet werden.", "The document cannot be edited.");
      const at = typeof getPos === "function" ? getPos() : undefined;
      const blocks = answer.kind === "diagram" ? diagramBlock(doc.schema, answer.source) : plainTextBlocks(doc.schema, answer.text);
      const tr = typeof at === "number" && doc.state.doc.nodeAt(at)?.type.name === "drawBlock" ? insertBelowNode(doc.state, at, blocks, false) : null;
      if (!tr) return t("Das Ergebnis konnte hier nicht eingefügt werden. Kopiere es stattdessen.", "The result could not be inserted here. Copy it instead.");
      beginUndoStep(doc.state);
      doc.view.dispatch(tr);
      beginUndoStep(doc.state);
    },
  };

  const layout = useMemo(() => blockPaperLayout(paper, size), [paper, size]);
  const paperName = (value: DrawBlockPaper) => ({ blank: t("Leer", "Blank"), lined: t("Liniert", "Lined"), grid: t("Kariert", "Grid||paper") })[value];
  const status =
    sync.status === "saving" ? t("Wird gespeichert …", "Saving …") : sync.status === "dirty" ? t("Nicht gespeichert", "Not saved") : sync.status === "error" ? t("Nicht gespeichert – neuer Versuch folgt", "Not saved – trying again") : t("Gespeichert", "Saved");
  return (
    <div
      ref={attachBlock}
      tabIndex={-1}
      className={`ink-block${active ? " is-active" : ""}`}
      role="group"
      aria-label={t("Handschrift", "Handwriting")}
      onDragStart={(e) => e.preventDefault()}
      onPointerDownCapture={(e) => {
        if (!writable) return;
        const touch = e.pointerType === "pen" || e.pointerType === "touch";
        // A pen or finger on a block entered with the mouse: the hand rests now.
        if (active) {
          if (touch && !shielded) setShielded(true);
          return;
        }
        if (e.target instanceof Element && e.target.closest(".ink-block-resize, .ink-block-actions")) return;
        // Nothing on the surface enters drawing (#322): a pen, a finger or a
        // mouse on an existing block scrolls the document or does nothing;
        // "Zeichnen" starts drawing. The event stops here; its default
        // (scrolling, text selection) stays.
        e.stopPropagation();
      }}
    >
      {active && writable && (
        <InkToolbar editor={ink} label={t("Zeichenwerkzeuge", "Drawing tools")}>
          <label className="ink-block-paper flex-row items-center m-[0_theme(--spacing-fixed-4)_0_0]">
            <Select value={paper} aria-label={t("Papier", "Paper")} onChange={(e) => updateAttributes({ paper: drawBlockPaper(e.target.value) })}>
              {DRAW_BLOCK_PAPERS.map((value) => (
                <option key={value} value={value}>
                  {paperName(value)}
                </option>
              ))}
            </Select>
          </label>
          <span className="ink-status [font-size:var(--text-sm)] whitespace-nowrap" role="status">
            {status}
          </span>
          <button
            type="button"
            className="ink-done"
            onClick={() => finish()}
          >
            <Check size={17} />
            <span>{t("Fertig", "Done")}</span>
          </button>
        </InkToolbar>
      )}
      {!active && writable && loaded && (
        <div className="ink-block-actions">
          <button type="button" className="ink-block-start" onClick={() => activate(coarse())}>
            <PencilSimple size={16} /> {t("Zeichnen", "Draw")}
          </button>
          <button
            type="button"
            className="ink-block-more"
            aria-label={t("Weitere Aktionen für den Zeichenblock", "More actions for the drawing block")}
            title={t("Weitere Aktionen", "More actions")}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onClick={(e) => {
              const owner = e.currentTarget;
              const anchor = owner.getBoundingClientRect();
              setMenu((open) => (open ? null : { anchor, owner }));
            }}
          >
            <DotsThree size={18} weight="bold" />
          </button>
        </div>
      )}
      {menu &&
        !active &&
        writable &&
        createPortal(
          <BlockMenu
            anchor={menu.anchor}
            owner={menu.owner}
            placement="below"
            label={t("Zeichenblock", "Drawing block")}
            className="ink-block-menu"
            views={{ main: { title: t("Zeichenblock", "Drawing block"), items: menuItems() } }}
            onClose={closeMenu}
          />,
          layerHost(menu.owner),
        )}
      {tip && active && (
        // Any press on it dismisses it (a pen's too: its taps give no click
        // outside buttons, pen-hover.ts).
        <div className="ink-block-tip absolute top-fixed-8 left-[50%] z-4 flex items-center gap-fixed-4 max-w-[calc(100%-theme(--spacing-fixed-16))] p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-4)_theme(--spacing-fixed-4)_theme(--spacing-fixed-12)] [background:var(--bg)] text-secondary-text [box-shadow:theme(--ink-block-tip-shadow)] [font-size:var(--text-md)] [line-height:1.35] cursor-default" role="status" aria-live="polite" onPointerDown={() => setTip(false)}>
          <span>{t("Tipp: Nach „Fertig“ änderst du die Höhe am unteren Rand.", "Tip: After “Done”, change the height at the bottom edge.")}</span>
          <button type="button" className="ink-block-tip-close flex-none place-items-center w-fixed-28 h-fixed-28" aria-label={t("Hinweis schließen", "Dismiss")} onClick={() => setTip(false)}>
            ×
          </button>
        </div>
      )}
      {active && writable && shielded && <InkTouchShield block={root} onDone={finish} />}
      {notice && (
        <p className="notebook-notice flex items-center gap-fixed-8 m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="status">
          {notice}
          <button type="button" className="icon-button" aria-label={t("Hinweis schließen", "Dismiss")} onClick={() => setNotice("")}>
            ×
          </button>
        </p>
      )}
      <div ref={surfaceRef} className="ink-block-surface" style={{ aspectRatio: `${DRAW_BLOCK_WIDTH} / ${height}` }}>
        <PaperSvg layout={layout} />
        {loaded && (
          <InkLayer
            page={id}
            size={size}
            editor={ink}
            editing={writable && active}
            fingersScroll={!active}
            holdPage={writable && active}
            // Two fingers scroll the page, also while the shield holds the
            // rest of it (#440).
            onPan={active ? (_dx, dy) => scrollPageBy(scrollerOf(root.current), dy) : undefined}
            onConvert={writable && canRecognize ? () => { convert().catch((cause) => reportError(cause)); } : undefined}
            aiPageId={writable ? pageId : undefined}
            aiInsert={aiInsert}
            label={t("Handschrift", "Handwriting")}
          />
        )}
        {writable && active && <div ref={dotRef} className="ink-pen-dot absolute left-[var(--dot-x,_0)] top-[var(--dot-y,_0)] z-3 rounded-[50%] pointer-events-none" aria-hidden="true" />}
      </div>
      {/* Only while not drawing (#324): a palm resting on the block's edge
          must not change its height mid-stroke. */}
      {writable && !active && (
        <div
          className="ink-block-resize"
          role="separator"
          aria-orientation="horizontal"
          tabIndex={0}
          aria-label={t("Höhe der Zeichnung", "Height of the drawing")}
          aria-valuemin={DRAW_BLOCK_HEIGHTS.min}
          aria-valuemax={DRAW_BLOCK_HEIGHTS.max}
          aria-valuenow={height}
          title={t("Ziehen, um die Höhe zu ändern", "Drag to change the height")}
          onPointerDown={startResize}
          onKeyDown={resizeKey}
        />
      )}
    </div>
  );
}
