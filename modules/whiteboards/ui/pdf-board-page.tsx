"use client";
// A PDF page on the whiteboard (#455), sharp at any zoom, with the PDF's
// annotations.
//
// The page used to be drawn once for its size on the board (at most 1200 px)
// and then scaled with the board: zoomed in, the pixels grew – blurry, while
// the viewer (a double click) drew it for the screen. Now it is drawn for
// the size it has on the screen (modules/whiteboards/whiteboard-pdf-pages.ts
// pdfRenderWidth: size × zoom × device pixel ratio, in steps, capped), once
// the zoom has settled and only while the element is near the visible part
// of the board; elsewhere it keeps what it has (or a first drawing at 100 %,
// which the exports need too). Drawings are kept per page, step and
// annotations in a small cache with a pixel budget, so zooming back and
// forth or paging through draws nothing twice.
//
// The annotations (the PDF's ink, `<file>/ink`, made in the PDF viewer) are
// drawn into the same picture – so the exports, which copy the page's
// pixels (board-export.ts), have them too – unless the element hides them
// (`hideInk`, the button in its bar). Saving ink in the viewer shows the
// new ink here at once (PDF_INK_EVENT).
import type { JsonValue } from "@/modules/shared/json-value";
import { useEffectEvent, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { CaretLeft, CaretRight, FilePdf, Highlighter } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PDF_INK_EVENT, loadPdf, renderPage, type PdfDocument } from "@/modules/ui/ui/pdf-loader";
import { onFileContent, useFileContent } from "@/modules/ui/ui/file-content";
import { fileIdOf } from "@/modules/shared/file-cells";
import { useBoard } from "./board-context";
import { currentPage, pdfRenderWidth, shownPages } from "@/modules/whiteboards/whiteboard-pdf-pages";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import type { InkDoc, InkItem } from "@/modules/shared/ink/model";

export const EMBED_BAR = "wb-embed-bar flex h-7 flex-none cursor-move items-center gap-1.5 pr-1.5 pl-2.5 text-sm pointer-coarse:h-8";
export const EMBED_BAR_BUTTON = "inline-flex cursor-pointer rounded-control p-0.75 text-inherit";
const PDF_BUTTON = `${EMBED_BAR_BUTTON} hover-any:enabled:bg-wb-pdf-edge hover-any:enabled:bg-position-[initial]`;

const BAR = 28;
// Pages of the PDFs shown on the board (for the page buttons).
const pageCounts = new Map<string, number>();
export const pdfPageCount = (src: string) => pageCounts.get(src) || 0;

// ---- annotations ----

type Ink = { doc: InkDoc; version: number };
const inks = new Map<string, Promise<Ink | null>>();
// Told the address or the id of the file whose ink or content changed.
const inkListeners = new Set<(changed: string) => void>();
if (globalThis.window)
  window.addEventListener(PDF_INK_EVENT, (e) => {
    const src = e instanceof CustomEvent && e.detail?.src;
    if (!src) return;
    inks.delete(src);
    inkListeners.forEach((l) => l(src));
  });
onFileContent((id) => {
  const same = (src: string) => fileIdOf(src)?.toLowerCase() === id;
  for (const map of [pageCounts, inks, pictureData]) for (const src of map.keys()) if (same(src)) map.delete(src);
  for (const [key, picture] of kept)
    if (same(key.split("|")[0])) {
      kept.delete(key);
      keptPixels -= pixels(picture);
    }
  for (const listener of inkListeners) listener(id);
});
function loadInk(src: string): Promise<Ink | null> {
  let ink = inks.get(src);
  if (!ink) {
    ink = (async () => {
      try {
        const response = await fetch(`${src}/ink`, { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) return null;
        const data: { doc?: JsonValue; version?: number } = await response.json();
        const { parseInk } = await import("@/modules/shared/ink/model");
        return { doc: parseInk(data.doc), version: Number(data.version) || 0 };
      } catch {
        // Without ink (no access, an older server) the page still shows.
        return null;
      }
    })();
    inks.set(src, ink);
  }
  return ink;
}
// Whether the PDF has annotations on any page.
const hasAnyInk = (ink: Ink | null) => !!ink && Object.values(ink.doc.pages).some((list) => list.length > 0);

// Pictures in the ink as data: an SVG drawn as an image loads nothing.
const pictureData = new Map<string, Promise<string | null>>();
function fileData(url: string) {
  let data = pictureData.get(url);
  if (!data) {
    data = (async () => {
      try {
        const response = await fetch(url, { credentials: "same-origin" });
        if (!response.ok) return null;
        const blob = await response.blob();
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      } catch {
        return null;
      }
    })();
    pictureData.set(url, data);
  }
  return data;
}
async function svgImage(svg: string) {
  const image = new Image();
  image.decoding = "async";
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  return image;
}
// The ink of one page over the drawn page (in page units, scaled to the
// canvas). Highlighter under everything multiplies with the page, as in
// the viewer's ink layer.
async function drawInk(canvas: HTMLCanvasElement, src: string, items: InkItem[], size: { width: number; height: number }) {
  const { inkSvg, splitHighlights } = await import("@/modules/notebooks/ink/svg");
  const files = [...new Set(items.flatMap((i) => (i.type === "image" && i.file ? [i.file] : [])))];
  // Files of the PDF's page: next to the PDF's own address.
  const base = src.replace(/[^/]+$/, "");
  const data = new Map(await Promise.all(files.map(async (f) => [f, await fileData(base + f)] as const)));
  const imageHref = (file: string) => data.get(file) ?? null;
  const under = splitHighlights(items);
  const highlights = items.slice(0, under).filter((i) => i.type === "highlighter");
  const rest = items.filter((i, index) => !(index < under && i.type === "highlighter"));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (highlights.length) {
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(await svgImage(inkSvg(highlights, size)), 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "source-over";
  }
  if (rest.length) ctx.drawImage(await svgImage(inkSvg(rest, size, { imageHref })), 0, 0, canvas.width, canvas.height);
}

// ---- drawings, kept per page, step and annotations ----

const BUDGET = 40_000_000; // pixels kept, about 160 MB at most
const kept = new Map<string, ImageBitmap | HTMLCanvasElement>();
let keptPixels = 0;
const pixels = (p: { width: number; height: number }) => p.width * p.height;
function keep(key: string, picture: ImageBitmap | HTMLCanvasElement) {
  const old = kept.get(key);
  if (old) {
    keptPixels -= pixels(old);
    kept.delete(key);
  }
  kept.set(key, picture);
  keptPixels += pixels(picture);
  // The least recently used go first.
  for (const [k, p] of kept) {
    if (keptPixels <= BUDGET || kept.size <= 1) break;
    kept.delete(k);
    keptPixels -= pixels(p);
    if ("close" in p) p.close();
  }
}
function keptPicture(key: string) {
  const picture = kept.get(key);
  if (picture) {
    // Used again: to the end of the queue.
    kept.delete(key);
    kept.set(key, picture);
  }
  return picture;
}
async function drawn(doc: PdfDocument, src: string, number: number, width: number, ink: InkItem[] | null, inkKey: string) {
  const key = `${src}|${number}|${width}|${inkKey}`;
  const found = keptPicture(key);
  if (found) return found;
  const aside = document.createElement("canvas");
  await renderPage(doc, number, aside, width, 1);
  if (!aside.width) throw new Error("render");
  if (ink?.length) {
    const page = await doc.getPage(number);
    const { width: w, height: h } = page.getViewport({ scale: 1 });
    try {
      await drawInk(aside, src, ink, { width: w, height: h });
    } catch {
      // The page without its ink rather than nothing.
    }
  }
  let picture: ImageBitmap | HTMLCanvasElement = aside;
  try {
    picture = await createImageBitmap(aside);
    aside.width = aside.height = 0;
  } catch {}
  keep(key, picture);
  return picture;
}

// The zoom, once it has stayed for a moment (no drawing during a pinch).
function useSettled(value: number, delay = 250) {
  const [settled, setSettled] = useState(value);
  useSubscription(() => {
    const timer = value === settled ? undefined : setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, settled, delay]);
  return settled;
}
// Near the visible part of the screen (the board's transform included).
// Not near until the observer says so: a board opened zoomed in draws only
// the pages on screen sharp.
function useNearScreen(el: React.RefObject<Element | null>) {
  const [near, setNear] = useState(() => !globalThis.IntersectionObserver);
  useSubscription(() => {
    const node = el.current;
    const io = node && globalThis.IntersectionObserver
      ? new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: "200px" })
      : null;
    if (node) io?.observe(node);
    return () => io?.disconnect();
  }, [el]);
  return near;
}

export function PdfBoardPage({ item, src, interactive }: { item: WhiteboardItem; src: string; interactive: boolean }) {
  const t = useT();
  const board = useBoard();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [count, setCount] = useState(pageCounts.get(src) || 0);
  const [failed, setFailed] = useState(false);
  const [aspect, setAspect] = useState(0);
  const [ink, setInk] = useState<Ink | null>(null);
  // Another version of the file (#1659): drawn anew.
  const content = useFileContent(src);
  const page = currentPage(item, count);
  const pages = shownPages(item, count);
  const at = pages.indexOf(page);
  const zoom = useSettled(board?.zoom ?? 1);
  const near = useNearScreen(canvas);
  const showInk = !item.hideInk;
  // What is drawn now (to know whether a sharper drawing is needed).
  const shown = useRef<{ key: string; width: number } | null>(null);

  useSubscription(() => {
    let version = 0;
    const listener = (changed: string) => {
      if (changed !== src && changed !== fileIdOf(src)?.toLowerCase()) return;
      const request = ++version;
      loadInk(src).then((loaded) => {
        if (version === request) setInk(loaded);
      }).catch(() => console.warn("Whiteboard PDF annotations unavailable"));
    };
    inkListeners.add(listener);
    listener(src);
    return () => {
      version++;
      inkListeners.delete(listener);
    };
  }, [src]);

  const box = { w: Math.max(1, item.w), h: Math.max(1, item.h - BAR) };
  const dpr = globalThis.window?.devicePixelRatio || 1;
  // Off screen: no sharper drawing than at 100 % (the exports need one).
  const width = pdfRenderWidth({ box, pageAspect: aspect, zoom: near ? zoom : Math.min(zoom, 1), dpr });
  const items = showInk && ink ? ink.doc.pages[String(page)] || [] : null;
  const inkKey = items?.length ? `ink${ink!.version}` : "plain";
  const key = `${page}|${inkKey}|${content}`;
  const drawingInputs = useEffectEvent(() => ({ page, box, zoom, dpr, items, inkKey, aspect }));
  useSubscription(() => {
    // Off screen with a drawing of this page already: kept as it is.
    if (!near && shown.current?.key === key) return () => {};
    const { page, box, zoom, dpr, items, inkKey, aspect } = drawingInputs();
    let alive = true;
    const timer = setTimeout(() => {
      loadPdf(src)
        .then(async (doc) => {
          if (!alive) return;
          pageCounts.set(src, doc.numPages);
          setCount(doc.numPages);
          const number = Math.min(page, doc.numPages);
          const viewport = (await doc.getPage(number)).getViewport({ scale: 1 });
          const pageAspect = viewport.width / Math.max(1, viewport.height);
          if (alive) setAspect(pageAspect);
          // The width for this page's own proportions.
          const exact = pageAspect === aspect ? width : pdfRenderWidth({ box, pageAspect, zoom: near ? zoom : Math.min(zoom, 1), dpr });
          if (shown.current?.key === key && shown.current.width === exact) return;
          const picture = await drawn(doc, src, number, exact, items, `${inkKey}`);
          const el = canvas.current;
          if (!alive || !el) return;
          el.width = picture.width;
          el.height = picture.height;
          el.getContext("2d")?.drawImage(picture, 0, 0);
          el.dataset.drawn = String(exact);
          shown.current = { key, width: exact };
        })
        .catch(() => alive && setFailed(true));
    }, 60);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // `box` and `items` follow from the keys below.
  }, [src, key, width, near]);

  const label = count > 0 && pages.length < count ? `${page} · ${at + 1}/${pages.length}` : `${page}/${count}`;
  const editable = !!board?.editable && interactive;
  return (
    <div className="wb-pdf flex h-full w-full flex-col overflow-hidden rounded-[0.5rem] text-wb-embed-ink">
      <div className={`${EMBED_BAR} border-b border-b-wb-pdf-edge bg-wb-pdf-bar bg-position-[initial]`}>
        <FilePdf size={14} />
        <span className="min-w-0 flex-1 truncate" title={item.text || "PDF"}>{item.text || "PDF"}</span>
        {editable && hasAnyInk(ink) && (
          <button
            type="button"
            className={`${PDF_BUTTON} aria-pressed:text-wb-pdf-ink`}
            data-wb-pdf="ink"
            aria-pressed={showInk}
            aria-label={showInk ? t("Anmerkungen ausblenden", "Hide annotations") : t("Anmerkungen einblenden", "Show annotations")}
            title={showInk ? t("Anmerkungen ausblenden", "Hide annotations") : t("Anmerkungen einblenden", "Show annotations")}
          >
            <Highlighter size={12} weight={showInk ? "fill" : "regular"} />
          </button>
        )}
        {interactive && pages.length > 1 && (
          <span className="wb-pdf-nav inline-flex min-w-0 flex-none items-center gap-0.5 truncate tabular-nums">
            <button type="button" className={PDF_BUTTON} data-wb-pdf="prev" disabled={at <= 0} aria-label={t("Vorherige Seite", "Previous page")}>
              <CaretLeft size={12} />
            </button>
            <span className="min-w-0 flex-1 truncate" title={t(`Seite ${page} von ${count}`, `Page ${page} of ${count}`)}>{label}</span>
            <button type="button" className={PDF_BUTTON} data-wb-pdf="next" disabled={at >= pages.length - 1} aria-label={t("Nächste Seite", "Next page")}>
              <CaretRight size={12} />
            </button>
          </span>
        )}
      </div>
      {failed ? (
        <p className="m-auto text-wb-page-note">{t("PDF nicht verfügbar", "PDF not available")}</p>
      ) : (
        <canvas
          ref={canvas}
          className="wb-pdf-page min-h-0 w-full flex-1 bg-white bg-position-[initial] object-contain"
          aria-label={t(`Seite ${page} von ${item.text || "PDF"}`, `Page ${page} of ${item.text || "PDF"}`)}
        />
      )}
    </div>
  );
}
