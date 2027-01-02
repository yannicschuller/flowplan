"use client";
// PDF preview and viewer, rendered with pdf.js in the browser (the file is
// fetched like a download and drawn onto canvases – the browser's own PDF
// plug-in never runs). openPdf() opens the viewer from anywhere; the host is
// mounted once in the root layout and loads the viewer (pdf-viewer-dialog.tsx)
// when a PDF is opened. What reads and draws one is in pdf-document.tsx.
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { loadView } from "@/components/load-view";
import { ViewerLoading } from "@/components/viewer-state";
import { ViewerLayer } from "./viewer-layer";
import { ArrowsOut, SidebarSimple } from "@phosphor-icons/react";
import { LocaleProvider, useLocale, useT } from "./i18n";
import type { Locale } from "@/lib/i18n";
import { fileBlockDisplay } from "@/lib/file-blocks";
import { VERSION_QUERY } from "@/lib/file-address";
import { useViewerEntry } from "./use-viewer-entry";
import { preparePrint } from "./print-ready";

export type PdfDocument = import("pdfjs-dist").PDFDocumentProxy;
// The viewer itself (pages, zoom, annotating) loads on first use, as does
// the side panel (pdf-panel.tsx, #392).
const PdfViewerDialog = lazy(() => loadView(() => import("./pdf-viewer-dialog"), { viewer: true }));
const PdfPanel = lazy(() => loadView(() => import("./pdf-panel"), { viewer: true }));
// The menu of a PDF's link, so that no page carries the menus for it: this
// host is in the root layout, also on the sign-in page.
const ContextMenu = lazy(() => loadView(() => import("./context-menu").then((m) => ({ default: m.ContextMenu }))));
// Reading and drawing a PDF (pdf-document.tsx): only with a block to draw, so
// that no page carries it for the links alone.
const PdfInline = lazy(() => loadView(() => import("./pdf-document").then((m) => ({ default: m.PdfInline }))));
const EVENT = "flowplan:pdf";
// Sent with { src } when the annotations of a PDF were saved
// (pdf-annotations.tsx): PDFs on whiteboards show them (#455).
export const PDF_INK_EVENT = "flowplan:pdf-ink";
const PANEL_EVENT = "flowplan:pdf-panel";

export function openPdf(src: string, title: string, page?: number) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { src, title, page } }));
}
// "Im Seitenfenster öffnen": the PDF beside the page (in the app's shell;
// elsewhere the viewer opens), at `page` when given.
export function openPdfPanel(src: string, title: string, page?: number) {
  window.dispatchEvent(new CustomEvent(PANEL_EVENT, { detail: { src, title, page } }));
}
// Whether the side panel can open here (the app's shell has its place).
export const pdfPanelAvailable = () => typeof document !== "undefined" && !!document.getElementById("side-dock-root");
// A link or file name that points at a PDF in Flowplan.
export const isPdfName = (name: string) => /\.pdf$/i.test(name.trim());

// Also a Nextcloud file loaded for the viewers (#1274, lib/nextcloud.ts)
// and an earlier version of a file (#1659).
export const fileLink = new RegExp(String.raw`^/api/(files/[\w-]+${VERSION_QUERY}|share/[\w-]+/files/[\w-]+|nextcloud/[0-9a-f]{32}|share/[\w-]+/nextcloud/[0-9a-f]{32})$`);
// A preview is drawn once it comes near the edge of the screen, or of what
// scrolls in it (browsers that do not know `scrollMargin` load one as soon as
// it shows).
export const THUMBNAIL_NEAR = { rootMargin: "300px 0px", scrollMargin: "300px 0px" };
// The inline viewers of static PDF blocks at full width, by their element;
// unmounted once the element has left the page.
const inlineRoots = new Map<HTMLElement, Root>();
// The previews not drawn yet, and how to stop waiting for them.
const undrawn = new Map<HTMLElement, () => void>();
function onceNear(el: Element, then: () => void) {
  if (typeof IntersectionObserver === "undefined") return void then();
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    then();
  }, THUMBNAIL_NEAR);
  observer.observe(el);
  return observer;
}
// Static PDF blocks (read-only pages, published pages) get their preview:
// the first page, or at full width (#1000) and with all pages (#2001) the
// inline viewer.
function decorate(root: ParentNode, locale: Locale) {
  for (const [host, inline] of inlineRoots)
    if (!host.isConnected) {
      inlineRoots.delete(host);
      inline.unmount();
    }
  for (const [canvas, stop] of undrawn) if (!canvas.isConnected) stop();
  for (const block of root.querySelectorAll<HTMLElement>(".pdf-block[data-pdf]:not([data-ready])")) {
    if (block.closest(".ProseMirror")) continue;
    block.dataset.ready = "true";
    const src = block.dataset.pdf || "";
    if (!fileLink.test(src)) continue;
    const display = fileBlockDisplay(block.dataset.display, "pdf");
    if (display !== "compact") {
      const host = document.createElement("div");
      host.className = "pdf-inline-host";
      block.prepend(host);
      const inline = createRoot(host);
      inline.render(
        <LocaleProvider locale={locale}>
          <Suspense fallback={null}>
            <PdfInline src={src} title={block.dataset.title || "PDF"} pages={display === "pages"} />
          </Suspense>
        </LocaleProvider>,
      );
      inlineRoots.set(host, inline);
      continue;
    }
    const canvas = document.createElement("canvas");
    canvas.className = "pdf-thumb";
    canvas.width = 260;
    canvas.height = Math.round(260 * Math.SQRT2);
    block.prepend(canvas);
    let drawing: Promise<void> | undefined;
    const draw = () =>
      (drawing ??= (async () => {
        const part = await import("./pdf-document").catch(() => null);
        if (!part) canvas.remove();
        else {
          const done = await part.thumbnailTurn();
          const held = part.borrowPdf(src);
          await held.doc.then((doc) => part.renderPage(doc, 1, canvas, 260)).catch(() => canvas.remove());
          held.release();
          done();
        }
        stop();
      })());
    const observer = onceNear(canvas, draw);
    // Printed without having been seen, too.
    const printed = preparePrint({ element: () => canvas, draw });
    const stop = () => {
      observer?.disconnect();
      printed();
      undrawn.delete(canvas);
    };
    undrawn.set(canvas, stop);
  }
}

// The PDF a right-click or a long press is on: a PDF card (editor, read-only
// page), a link to a PDF in Flowplan, a file of the media library or a hit
// of the search ([data-pdf-src]).
function pdfAt(target: EventTarget | null): { src: string; title: string; element: HTMLElement } | null {
  const el = (target as Element | null)?.closest?.<HTMLElement>(".pdf-block[data-pdf], [data-pdf-src], a[href]");
  // A file of the media library has a menu of its own with this entry (#796).
  if (!el || el.closest("[data-own-menu]")) return null;
  if (el.matches(".pdf-block")) return fileLink.test(el.dataset.pdf || "") ? { src: el.dataset.pdf!, title: el.dataset.title || "PDF", element: el } : null;
  if (el.dataset.pdfSrc) return fileLink.test(el.dataset.pdfSrc) ? { src: el.dataset.pdfSrc, title: el.dataset.pdf || "PDF", element: el } : null;
  const href = el.getAttribute("href") || "";
  const title = el.dataset.pdf || el.textContent?.trim() || "";
  return fileLink.test(href) && (el.dataset.pdf || isPdfName(title)) ? { src: href, title: title || "PDF", element: el } : null;
}

export function PdfViewerHost() {
  const t = useT();
  const locale = useLocale();
  const localeRef = useRef(locale);
  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);
  // "Im Seitenfenster öffnen" (#392): right-click, the context menu key or
  // a long press on a PDF – where the side panel can open (the app).
  const [menu, setMenu] = useState<{ x: number; y: number; src: string; title: string } | null>(null);
  useEffect(() => {
    const show = (found: ReturnType<typeof pdfAt>, x: number, y: number) => {
      if (!found) return false;
      // From the keyboard there is no pointer: next to the element.
      if (!x && !y) {
        const rect = found.element.getBoundingClientRect();
        x = rect.left + 12;
        y = rect.top + Math.min(rect.height, 40);
      }
      setMenu({ x, y, src: found.src, title: found.title });
      return true;
    };
    const context = (event: MouseEvent) => {
      if (event.defaultPrevented || !pdfPanelAvailable()) return;
      if (show(pdfAt(event.target), event.clientX, event.clientY)) event.preventDefault();
    };
    // Touch: held still for half a second; the click after it is dropped.
    let press: { id: number; x: number; y: number; timer: number } | null = null,
      swallow: { at: number; element: HTMLElement } | null = null;
    const cancel = () => {
      if (press) window.clearTimeout(press.timer);
      press = null;
    };
    const down = (event: PointerEvent) => {
      cancel();
      if (event.pointerType !== "touch" || !pdfPanelAvailable()) return;
      const found = pdfAt(event.target);
      if (!found) return;
      const { clientX: x, clientY: y } = event;
      press = { id: event.pointerId, x, y, timer: window.setTimeout(() => {
        press = null;
        if (show(found, x, y)) swallow = { at: Date.now(), element: found.element };
      }, 550) };
    };
    const move = (event: PointerEvent) => {
      if (press && press.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancel();
    };
    // Only the click the held finger lets go on – not a tap in the menu.
    const click = (event: MouseEvent) => {
      const held = swallow;
      swallow = null;
      if (!held || Date.now() - held.at > 1500 || !held.element.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("contextmenu", context);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", cancel, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("click", click, true);
    return () => {
      cancel();
      document.removeEventListener("contextmenu", context);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", cancel, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("click", click, true);
    };
  }, []);
  // Links to PDFs in Flowplan open the viewer instead of downloading.
  // In text being edited only with ⌘/Ctrl, so clicking still places the caret.
  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link) return;
      const href = link.getAttribute("href") || "";
      const block = link.closest<HTMLElement>(".pdf-block");
      // A link to a page of a PDF (the caption of a region taken from the
      // side panel, #392): the panel at that page.
      const [file, hash = ""] = href.split("#");
      const page = /^pdf-page=(\d{1,6})$/.exec(hash)?.[1];
      if (page && fileLink.test(file)) {
        // Also in text being edited (like other links there).
        event.preventDefault();
        openPdfPanel(file, link.dataset.pdf || pdfTitleOf(link.textContent || ""), Number(page));
        return;
      }
      const title = link.dataset.pdf || block?.dataset.title || link.textContent?.trim() || "PDF";
      if (!fileLink.test(href) || !(link.dataset.pdf || block || isPdfName(title))) return;
      if (link.closest("[contenteditable=true]") && !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      openPdf(href, title);
    };
    document.addEventListener("click", click, true);
    decorate(document, localeRef.current);
    // Only added content that brings a PDF block along (not every edit).
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node instanceof HTMLElement && (node.matches(".pdf-block") || node.querySelector(".pdf-block"))) {
            decorate(document, localeRef.current);
            return;
          }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("click", click, true);
      observer.disconnect();
    };
  }, []);
  // Unsaved ink is saved before Back closes the viewer (#1639).
  const beforeBack = useRef<(() => Promise<boolean>) | null>(null);
  const [open, setOpen] = useViewerEntry<{ src: string; title: string; page?: number; n: number }>(beforeBack);
  // The side panel: kept while it is open, with the PDF it shows (another
  // one replaces it, the same one goes to the page asked for).
  const [panel, setPanel] = useState<{ src: string; title: string; page?: number; n: number } | null>(null);
  useEffect(() => {
    let n = 0;
    type Detail = { src: string; title: string; page?: number };
    const show = (event: Event) => {
      const detail = (event as CustomEvent<Detail>).detail;
      if (!fileLink.test(detail?.src || "")) return;
      // A new viewer each time (fresh zoom, page and ink).
      setOpen({ src: detail.src, title: detail.title, page: detail.page, n: ++n });
    };
    const side = (event: Event) => {
      const detail = (event as CustomEvent<Detail>).detail;
      if (!fileLink.test(detail?.src || "")) return;
      if (!pdfPanelAvailable()) return setOpen({ src: detail.src, title: detail.title, page: detail.page, n: ++n });
      setPanel({ src: detail.src, title: detail.title || "PDF", page: detail.page, n: ++n });
    };
    window.addEventListener(EVENT, show);
    window.addEventListener(PANEL_EVENT, side);
    return () => {
      window.removeEventListener(EVENT, show);
      window.removeEventListener(PANEL_EVENT, side);
    };
  }, [setOpen]);
  return (
    <>
      {menu && (
        <ViewerLayer>
          <Suspense fallback={null}>
            <ContextMenu
              x={menu.x}
              y={menu.y}
              label={menu.title}
              onClose={() => setMenu(null)}
              items={[
                { icon: <SidebarSimple />, label: t("Im Seitenfenster öffnen", "Open in side panel"), run: () => openPdfPanel(menu.src, menu.title) },
                { icon: <ArrowsOut />, label: t("Im PDF-Viewer öffnen", "Open in the PDF viewer"), run: () => openPdf(menu.src, menu.title) },
              ]}
            />
          </Suspense>
        </ViewerLayer>
      )}
      {panel && (
        // The side panel loads beside the page, nothing over it; only when
        // it cannot load does its card stand over the page (#725).
        <Suspense fallback={null}>
          <PdfPanel src={panel.src} title={panel.title} page={panel.page} request={panel.n} onClose={() => setPanel(null)} />
        </Suspense>
      )}
      {open && (
        <ViewerLayer>
          <Suspense fallback={<ViewerLoading title={open.title} onClose={() => setOpen(null)} />}>
            <PdfViewerDialog key={open.n} src={open.src} title={open.title} page={open.page} onClose={() => setOpen(null)} beforeBack={beforeBack} />
          </Suspense>
        </ViewerLayer>
      )}
    </>
  );
}
// The PDF's name from a caption "Name.pdf, S. 3" / "Name.pdf, p. 3".
const pdfTitleOf = (caption: string) => caption.trim().replace(/,\s*\S+\s*\d+\s*$/, "") || "PDF";
