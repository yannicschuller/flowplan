"use client";
// "Alle Seiten" (#2001): a PDF block with its pages one below the other at
// the block's width, loaded with the first block shown that way
// (PdfInline, pdf-viewer.tsx). A page is drawn when it comes near the
// visible area and released again when it is far away, so a long file holds
// a handful of canvases; its place keeps the page's proportions. The first
// pages show, the rest after "Alle … Seiten zeigen".
import { useEffect, useRef, useState } from "react";
import type { PageSize } from "@/lib/ink/coords";
import { nearPages, PDF_PAGES_FIRST } from "@/lib/pdf-stack";
import { scrollParent } from "./block-autoscroll";
import { useT } from "./i18n";
import { useFirstPageSize } from "./pdf-page-size";
import { PiecesError } from "@/lib/pdf-pieces";
import { allParts, holdParts, partsAgain, renderPage, stopDrawing, withParts } from "./pdf-document";
import { type PdfDocument } from "./pdf-viewer";
import { preparePrint } from "./print-ready";

// Drawn this far before it is seen, kept this far after.
const NEAR = "900px 0px";
// For print: sharp on paper, a picture of some 200 KB per page.
const PRINT_WIDTH = 1240;

export default function PdfPages({ doc, width, name, onOpen, onDrawn }: { doc: PdfDocument; width: number; name: string; onOpen: (page: number) => void; onDrawn: () => void }) {
  const t = useT();
  const total = doc.numPages;
  const [all, setAll] = useState(false);
  const count = all ? total : Math.min(total, PDF_PAGES_FIRST);
  const placeholder = useFirstPageSize(doc);
  const list = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    const el = list.current;
    if (!el || placeholder === undefined) return;
    const pages = [...el.querySelectorAll("[data-pdf-page]")];
    if (typeof IntersectionObserver === "undefined") return setNear(new Set(pages.map((_, i) => i + 1)));
    // The margin counts from what scrolls the page, not from the window.
    const scroller = scrollParent(el);
    const root = scroller && scroller !== document.body && scroller !== document.documentElement ? scroller : null;
    const observer = new IntersectionObserver(
      (entries) => setNear((before) => nearPages(before, entries.map((e) => ({ page: Number((e.target as HTMLElement).dataset.pdfPage), near: e.isIntersecting })))),
      { root, rootMargin: NEAR },
    );
    for (const page of pages) observer.observe(page);
    return () => observer.disconnect();
  }, [count, placeholder]);

  // Printing copies the page (print-page.ts): what is not drawn right now
  // goes into the copy as a picture.
  const [prints, setPrints] = useState<ReadonlyMap<number, string>>(new Map());
  const made = useRef(new Map<number, string>());
  useEffect(() => {
    const urls = made.current;
    const draw = async (alive: () => boolean) => {
      if (count > PDF_PAGES_FIRST) await allParts(doc);
      const drawn = new Set([...(list.current?.querySelectorAll<HTMLElement>("[data-pdf-page][data-drawn]") ?? [])].map((el) => Number(el.dataset.pdfPage)));
      for (let page = 1; page <= count && alive(); page++) {
        if (drawn.has(page) || urls.has(page)) continue;
        const canvas = document.createElement("canvas");
        await renderPage(doc, page, canvas, PRINT_WIDTH, 1);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
        canvas.width = canvas.height = 0;
        if (!blob || !alive()) continue;
        urls.set(page, URL.createObjectURL(blob));
        setPrints(new Map(urls));
      }
      // Until the last one is in the document.
      await new Promise((resolve) => setTimeout(resolve));
    };
    const stop = preparePrint({ element: () => list.current, draw });
    return () => {
      stop();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [doc, count]);

  // All of them: the file is needed whole, for print at the latest.
  useEffect(() => {
    if (!all) return;
    const held = holdParts(doc);
    held.done.catch(() => {});
    return held.release;
  }, [doc, all]);

  // The button is gone once pressed: the first of the new pages takes over.
  const more = useRef(false);
  useEffect(() => {
    if (!all || !more.current) return;
    more.current = false;
    list.current?.querySelector<HTMLElement>(`[data-pdf-page="${PDF_PAGES_FIRST + 1}"]`)?.focus({ preventScroll: true });
  }, [all]);

  return (
    <>
      <div className="pdf-stack" ref={list}>
        {Array.from({ length: count }, (_, i) => (
          <StackedPage
            key={i}
            doc={doc}
            number={i + 1}
            width={width}
            near={near.has(i + 1)}
            placeholder={placeholder}
            print={prints.get(i + 1)}
            label={t(`Seite ${i + 1} von ${total} im PDF-Viewer öffnen: ${name}`, `Open page ${i + 1} of ${total} in the PDF viewer: ${name}`)}
            onOpen={onOpen}
            onDrawn={onDrawn}
          />
        ))}
      </div>
      {count < total && (
        <button
          type="button"
          className="button compact pdf-stack-more"
          onClick={() => {
            more.current = true;
            setAll(true);
          }}
        >
          {t(`Alle ${total} Seiten zeigen`, `Show all ${total} pages`)}
        </button>
      )}
    </>
  );
}

function StackedPage({
  doc,
  number,
  width,
  near,
  placeholder,
  print,
  label,
  onOpen,
  onDrawn,
}: {
  doc: PdfDocument;
  number: number;
  width: number;
  near: boolean;
  // Page 1's proportions until the page's own are known.
  placeholder: PageSize | null | undefined;
  print?: string;
  label: string;
  onOpen: (page: number) => void;
  onDrawn: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<PageSize | null>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!near || !width) return;
    let alive = true;
    // Drawn aside and copied over when done: another width keeps the page
    // shown until the sharp one is there. A page only scrolled past is not
    // drawn at all.
    const aside = document.createElement("canvas");
    const draw = async () => {
      try {
        const { width: w, height: h } = (await withParts(doc, doc.getPage(number))).getViewport({ scale: 1 });
        if (!alive) return;
        if (w > 0 && h > 0) setSize({ width: w, height: h });
        await renderPage(doc, number, aside, width);
        const el = canvas.current;
        if (!alive || !el || !aside.width) return;
        el.width = aside.width;
        el.height = aside.height;
        el.getContext("2d")?.drawImage(aside, 0, 0);
        setDrawn(true);
        onDrawn();
      } catch (error) {
        // The page's place stays empty; the viewer says what is wrong. A part
        // of the file that could not be had: once it is asked for again.
        if (alive && error instanceof PiecesError) void partsAgain(doc).then(() => (alive ? draw() : undefined));
      } finally {
        aside.width = aside.height = 0;
      }
    };
    const timer = setTimeout(draw, 60);
    return () => {
      alive = false;
      clearTimeout(timer);
      stopDrawing(aside);
    };
  }, [doc, number, width, near, onDrawn]);
  // Far away: the canvas and what pdf.js kept of the page go.
  useEffect(() => {
    const el = canvas.current;
    if (!near) return;
    return () => {
      setDrawn(false);
      if (el) el.width = el.height = 0;
      void doc.getPage(number).then((page) => page.cleanup(), () => {});
    };
  }, [doc, number, near]);
  const shape = size ?? placeholder;
  return (
    <button
      type="button"
      className="pdf-stack-page"
      data-pdf-page={number}
      data-drawn={drawn ? "" : undefined}
      // One stop for the whole block with the keyboard: the button in its head.
      tabIndex={-1}
      aria-label={label}
      style={shape ? { aspectRatio: `${shape.width} / ${shape.height}` } : undefined}
      onClick={() => onOpen(number)}
    >
      <canvas ref={canvas} />
      {print && !drawn && <img src={print} alt="" className="pdf-stack-print" />}
    </button>
  );
}
