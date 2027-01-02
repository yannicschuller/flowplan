"use client";
// Pages of a PDF in a long list, each on a canvas of its own: the viewer and
// the side panel (pdf-annotations.tsx) and the sheets of a notebook
// (notebook/paper.tsx). A page is drawn when it comes near the visible area
// and its pixels are given back when it is far away, so scrolling through a
// long file holds a handful of canvases. Only the canvas goes: the place of
// the page and the ink over it stay as they are.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { PDFPageProxy } from "pdfjs-dist";
import { scrollParent } from "./block-autoscroll";
import { PiecesError } from "@/lib/pdf-pieces";
import { hasParts, loadPdf, partsAgain, renderPage, stopDrawing, withParts } from "./pdf-document";
import { type PdfDocument } from "./pdf-viewer";

// A page only scrolled past is not drawn at all; one shown already waits
// until its width rests (a pinch, the zoom keys, the side panel's edge being
// dragged) and is stretched meanwhile.
const PASSING_MS = 60;
const RESIZE_MS = 150;
// A page whose part of the file is still on its way says so after this.
const SLOW_MS = 600;

// What scrolls `el`: a margin of the observer counts from there, not from
// the window (null).
function scrollRoot(el: Element) {
  const scroller = scrollParent(el);
  return scroller && scroller !== document.body && scroller !== document.documentElement ? scroller : null;
}

// Whether the element is in the visible area or `margin` around it, now.
// `first`: until that is known.
export function useNear(ref: RefObject<Element | null>, margin: string, first = false) {
  const [near, setNear] = useState(first);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    let observer: IntersectionObserver;
    const watch = (root: HTMLElement | null) => {
      observer = new IntersectionObserver(
        (entries) => {
          const now = entries[entries.length - 1].isIntersecting;
          // What scrolls it only began to scroll since (pages laid out, zoomed in).
          const scroller = now || root ? null : scrollRoot(el);
          if (scroller) {
            observer.disconnect();
            return watch(scroller);
          }
          setNear(now);
        },
        { root, rootMargin: margin },
      );
      observer.observe(el);
    };
    watch(scrollRoot(el));
    return () => observer.disconnect();
  }, [ref, margin]);
  return near;
}

// Draws page `page` of `source` (a file's address, or the document already
// open) onto `canvas`, `width` CSS pixels wide, while `near`. `atOnce`: the
// first drawing does not wait. True while nothing shows yet of a page that
// takes a while to arrive.
export function usePageCanvas(
  canvas: RefObject<HTMLCanvasElement | null>,
  { source, page, width, near, atOnce = false, onFail }: { source: string | PdfDocument; page: number; width: number; near: boolean; atOnce?: boolean; onFail?: (failed: boolean) => void },
): boolean {
  const shown = useRef<number | null>(null);
  // The page pdf.js keeps pictures and drawing steps of, also when its
  // drawing was stopped.
  const held = useRef<PDFPageProxy | null>(null);
  const failed = useRef(onFail);
  failed.current = onFail;
  const waits = useRef(!atOnce);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!near || width <= 0) return;
    let alive = true;
    // Drawn aside and copied over when done: after a zoom the page shown
    // before stays (stretched) until the sharp one is there, no blank flash.
    const aside = document.createElement("canvas");
    const draw = async () => {
      waits.current = true;
      let doc: PdfDocument | undefined;
      let late: ReturnType<typeof setTimeout> | undefined;
      try {
        doc = typeof source === "string" ? await loadPdf(source) : source;
        if (!alive) return;
        if (shown.current === null && hasParts(doc)) late = setTimeout(() => alive && setSlow(true), SLOW_MS);
        const opened = await withParts(doc, doc.getPage(page));
        // Scrolled past while it was fetched: stopDrawing had nothing to stop yet.
        if (!alive) return;
        if (held.current !== opened) held.current?.cleanup();
        held.current = opened;
        await renderPage(doc, page, aside, width);
        const el = canvas.current;
        if (!alive || !el || !aside.width) return;
        el.width = aside.width;
        el.height = aside.height;
        el.getContext("2d")?.drawImage(aside, 0, 0);
        shown.current = page;
      } catch (error) {
        if (!alive) return;
        failed.current?.(true);
        // A part of the file that could not be had: once it is asked for again.
        if (doc && error instanceof PiecesError) void partsAgain(doc).then(() => {
            if (!alive) return;
            failed.current?.(false);
            void draw();
          });
      } finally {
        clearTimeout(late);
        if (alive) setSlow(false);
        aside.width = aside.height = 0;
      }
    };
    const timer = setTimeout(draw, shown.current === page ? RESIZE_MS : waits.current && shown.current === null ? PASSING_MS : 0);
    return () => {
      alive = false;
      clearTimeout(timer);
      stopDrawing(aside);
    };
  }, [canvas, source, page, width, near]);
  // Far away, or gone: the canvas and what pdf.js kept of the page go. (A
  // canvas taken out of the document keeps its memory for a while in Safari.)
  useEffect(() => {
    const el = canvas.current;
    if (!near) return;
    return () => {
      if (el) el.width = el.height = 0;
      shown.current = null;
      held.current?.cleanup();
      held.current = null;
    };
  }, [canvas, near]);
  return slow;
}
