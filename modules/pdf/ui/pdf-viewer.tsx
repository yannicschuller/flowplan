"use client";
// PDF preview and viewer, rendered with pdf.js in the browser (the file is
// fetched like a download and drawn onto canvases – the browser's own PDF
// plug-in never runs). openPdf() opens the viewer from anywhere; the host is
// mounted once in the root layout and loads the viewer (pdf-viewer-dialog.tsx)
// when a PDF is opened. PdfThumbnail draws the first page; PdfInline is a
// PDF block at full width (#1000): one page at a time with paging.
import { Suspense, lazy, useEffectEvent, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { createRoot, type Root } from "react-dom/client";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { ViewerLoading } from "@/modules/ui/ui/viewer-state";
import { ArrowsOut, SidebarSimple } from "@phosphor-icons/react";
import { ContextMenu } from "@/modules/ui/ui/context-menu";
import { LocaleProvider, useLocale, useT } from "@/modules/i18n/ui/i18n";
import type { Locale } from "@/modules/i18n/i18n";
import { useViewerEntry } from "@/modules/ui/ui/use-viewer-entry";
import { EVENT, PANEL_EVENT, PdfInline, loadPdf, openPdf, openPdfPanel, pdfPanelAvailable, renderPage } from "@/modules/ui/ui/pdf-loader";
import { fileLink, isPdfName } from "@/modules/shared/file-url";

// The viewer itself (pages, zoom, annotating) loads on first use, as does
// the side panel (pdf-panel.tsx, #392).
const PdfViewerDialog = lazy(() => loadView(() => import("./pdf-viewer-dialog"), { viewer: true }));
const PdfPanel = lazy(() => loadView(() => import("./pdf-panel"), { viewer: true }));
// The inline viewers of static PDF blocks at full width, by their element;
// unmounted once the element has left the page.
const inlineRoots = new Map<HTMLElement, Root>();
// Static PDF blocks (read-only pages, published pages) get their preview:
// the first page, or at full width (#1000) the inline viewer.
function decorate(root: ParentNode, locale: Locale) {
  for (const [host, inline] of inlineRoots)
    if (!host.isConnected) {
      inlineRoots.delete(host);
      inline.unmount();
    }
  for (const block of root.querySelectorAll<HTMLElement>(".pdf-block[data-pdf]:not([data-ready])")) {
    if (block.closest(".ProseMirror")) continue;
    block.dataset.ready = "true";
    const src = block.dataset.pdf || "";
    if (!fileLink.test(src)) continue;
    if (block.dataset.display === "full") {
      const host = document.createElement("div");
      host.className = "pdf-inline-host";
      block.prepend(host);
      const inline = createRoot(host);
      inline.render(
        <LocaleProvider locale={locale}>
          <PdfInline src={src} title={block.dataset.title || "PDF"} />
        </LocaleProvider>,
      );
      inlineRoots.set(host, inline);
      continue;
    }
    const canvas = document.createElement("canvas");
    canvas.className = "pdf-thumb";
    block.prepend(canvas);
    loadPdf(src)
      .then((doc) => renderPage(doc, 1, canvas, 260))
      .catch(() => canvas.remove());
  }
}

// The PDF a right-click or a long press is on: a PDF card (editor, read-only
// page), a link to a PDF in Flowplan, a file of the media library or a hit
// of the search ([data-pdf-src]).
function pdfAt(target: EventTarget | null): { src: string; title: string; element: HTMLElement } | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>(".pdf-block[data-pdf], [data-pdf-src], a[href]");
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
  const decorateBlocks = useEffectEvent(() => decorate(document, locale));
  // "Im Seitenfenster öffnen" (#392): right-click, the context menu key or
  // a long press on a PDF – where the side panel can open (the app).
  const [menu, setMenu] = useState<{ x: number; y: number; src: string; title: string } | null>(null);
  useSubscription(() => {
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
      if (!held || Date.now() - held.at > 1500 || !(event.target instanceof Node) || !held.element.contains(event.target)) return;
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
  useSubscription(() => {
    const click = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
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
    decorateBlocks();
    // Only added content that brings a PDF block along (not every edit).
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node instanceof HTMLElement && (node.matches(".pdf-block") || node.querySelector(".pdf-block"))) {
            decorateBlocks();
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
  useSubscription(() => {
    let n = 0;
    type Detail = { src: string; title: string; page?: number };
    const show = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail: Detail = event.detail;
      if (!fileLink.test(detail?.src || "")) return;
      // A new viewer each time (fresh zoom, page and ink).
      setOpen({ src: detail.src, title: detail.title, page: detail.page, n: ++n });
    };
    const side = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail: Detail = event.detail;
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
      )}
      {panel && (
        // The side panel loads beside the page, nothing over it; only when
        // it cannot load does its card stand over the page (#725).
        <Suspense fallback={null}>
          <PdfPanel src={panel.src} title={panel.title} page={panel.page} request={panel.n} onClose={() => setPanel(null)} />
        </Suspense>
      )}
      {open && (
        <Suspense fallback={<ViewerLoading title={open.title} onClose={() => setOpen(null)} />}>
          <PdfViewerDialog key={open.n} src={open.src} title={open.title} page={open.page} onClose={() => setOpen(null)} beforeBack={beforeBack} />
        </Suspense>
      )}
    </>
  );
}
// The PDF's name from a caption "Name.pdf, S. 3" / "Name.pdf, p. 3".
const pdfTitleOf = (caption: string) => caption.trim().replace(/,\s*\S+\s*\d+\s*$/, "") || "PDF";
