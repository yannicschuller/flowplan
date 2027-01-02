"use client";
// Clickable links and the outline of a PDF (#813, lib/pdf-links.ts): the
// link areas over a page – transparent, placed from the annotations'
// rectangles through custom properties – and the contents list. Used by
// the PDF viewer and side panel (pdf-viewer-dialog.tsx, pdf-panel.tsx) and
// by notebooks made from a PDF (notebook/notebook-view.tsx). An internal
// link jumps (`onPlace`); an external one asks first ("Link öffnen:
// example.com?") and opens in a new tab without the opener or referrer.
// Loaded with the viewer, the side panel and the notebook view.
import { useCallback, useEffect, useRef, useState } from "react";
import "@/app/pdf-links.css";
import { useT } from "./i18n";
import { useFileContent } from "./file-content";
import { loadPdf } from "./pdf-document";
import { type PdfDocument } from "./pdf-viewer";
import { LinkQuestion } from "./link-question";
import { jumpedTo } from "@/lib/pdf-current-page";
import { isPlace, linkLabel, pageLinks, pdfOutline, type PdfDocLike, type PdfLink, type PdfOutlineItem, type PdfPlace } from "@/lib/pdf-links";

const asDoc = (doc: PdfDocument) => doc as unknown as PdfDocLike;

// One reading per document and page, shared by the viewer, the panel and
// the notebook's sheets.
const linksRead = new WeakMap<object, Map<number, Promise<PdfLink[]>>>();
export function linksOf(doc: PdfDocument, page: number): Promise<PdfLink[]> {
  let pages = linksRead.get(doc);
  if (!pages) linksRead.set(doc, (pages = new Map()));
  let links = pages.get(page);
  if (!links) {
    links = pageLinks(asDoc(doc), page).catch(() => []);
    pages.set(page, links);
  }
  return links;
}
const outlineRead = new WeakMap<object, Promise<PdfOutlineItem[]>>();
export function outlineOf(doc: PdfDocument): Promise<PdfOutlineItem[]> {
  let outline = outlineRead.get(doc);
  if (!outline) {
    outline = pdfOutline(asDoc(doc)).catch(() => []);
    outlineRead.set(doc, outline);
  }
  return outline;
}

// The outline of the document shown (empty while read or without one).
export function usePdfOutline(doc: PdfDocument | null): PdfOutlineItem[] {
  const [outline, setOutline] = useState<{ doc: PdfDocument; items: PdfOutlineItem[] } | null>(null);
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    void outlineOf(doc).then((items) => alive && setOutline({ doc, items }));
    return () => {
      alive = false;
    };
  }, [doc]);
  return outline && outline.doc === doc ? outline.items : [];
}

// Places a link area: fractions of the page as custom properties (the
// strict CSP allows no style attributes).
function placeLink(el: HTMLElement | null, link: PdfLink) {
  if (!el) return;
  el.style.setProperty("--pdf-link-x", `${link.x * 100}%`);
  el.style.setProperty("--pdf-link-y", `${link.y * 100}%`);
  el.style.setProperty("--pdf-link-w", `${link.w * 100}%`);
  el.style.setProperty("--pdf-link-h", `${link.h * 100}%`);
}

// The links of one page as transparent areas over it. `active`: they take
// taps (otherwise the pen and the lasso below get them). `reachable`:
// whether a page can be jumped to (a notebook may lack the sheet of a
// page) – links to others are left out.
export function PdfPageLinks({
  doc,
  page,
  active,
  onPlace,
  reachable,
  className = "",
}: {
  doc: PdfDocument | null;
  page: number;
  active: boolean;
  onPlace: (place: PdfPlace) => void;
  reachable?: (page: number) => boolean;
  className?: string;
}) {
  const t = useT();
  const [links, setLinks] = useState<PdfLink[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    void linksOf(doc, page).then((found) => alive && setLinks(found));
    return () => {
      alive = false;
    };
  }, [doc, page]);
  const close = useCallback(() => setAsking(null), []);
  const shown = links.filter((link) => !isPlace(link.target) || !reachable || reachable(link.target.page));
  if (!shown.length) return null;
  return (
    <div className={`pdf-links ink-ui${active ? " is-active" : ""}${className ? ` ${className}` : ""}`} data-pdf-links={page}>
      {shown.map((link, i) => {
        const target = link.target;
        const label = isPlace(target) ? t(`Zu Seite ${target.page}`, `To page ${target.page}`) : t(`Link öffnen: ${linkLabel(target.url)}`, `Open link: ${linkLabel(target.url)}`);
        return (
          <button
            key={i}
            type="button"
            ref={(el) => placeLink(el, link)}
            className={`pdf-link${isPlace(target) ? "" : " is-external"}`}
            aria-label={label}
            title={isPlace(target) ? label : target.url}
            tabIndex={active ? 0 : -1}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (isPlace(target)) onPlace(target);
              else setAsking(target.url);
            }}
          />
        );
      })}
      {asking && <LinkQuestion url={asking} onClose={close} />}
    </div>
  );
}

// The links of page `page` of the PDF at `src` over a notebook sheet made
// from it: read once the sheet comes near the visible area (a notebook of
// hundreds of PDF pages does not read them all up front).
export function SheetPdfLinks({ src, ...props }: { src: string } & Omit<Parameters<typeof PdfPageLinks>[0], "doc">) {
  const anchor = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [near, setNear] = useState(false);
  const content = useFileContent(src);
  useEffect(() => {
    const el = anchor.current;
    if (!el || near) return;
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near) return;
    let alive = true;
    loadPdf(src)
      .then((d) => alive && setDoc(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [near, src, content]);
  return (
    <>
      <div ref={anchor} className="pdf-links-anchor" aria-hidden="true" />
      {doc && <PdfPageLinks doc={doc} {...props} />}
    </>
  );
}

// The outline as a nested list of buttons; `current` marks the item of
// the page shown.
export function PdfOutlineList({ items, current, onPick, label }: { items: PdfOutlineItem[]; current?: number; onPick: (item: PdfOutlineItem) => void; label: string }) {
  // The last item at or before the current page.
  let marked = -1;
  if (current) items.forEach((item, i) => item.page <= current && (marked === -1 || item.page >= items[marked].page) && (marked = i));
  return (
    <nav className="pdf-outline" aria-label={label}>
      <ul>
        {items.map((item, i) => (
          <li key={i} className={`pdf-outline-item level-${Math.min(item.level, 5)}`}>
            <button type="button" aria-current={i === marked ? "location" : undefined} onClick={() => onPick(item)}>
              <span className="pdf-outline-title">{item.title}</span>
              <span className="pdf-outline-page" aria-hidden="true">
                {item.page}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// Scrolls a viewer's pages (pdf-annotations.tsx's .pdf-page-wrap) to a
// place: the page, and the height on it the link names (in points, as a
// share of the page's height).
export async function scrollToPlace(scroller: HTMLElement | null, doc: PdfDocument, place: PdfPlace) {
  let share = 0;
  if (place.y)
    try {
      const { height } = (await doc.getPage(place.page)).getViewport({ scale: 1 });
      share = height > 0 ? Math.min(1, place.y / height) : 0;
    } catch {}
  const page = scroller?.querySelector<HTMLElement>(`.pdf-page-wrap[data-page="${place.page}"]`);
  if (!scroller || !page) return false;
  const offset = share ? share * page.clientHeight - 40 : 0;
  scroller.scrollTo({ top: Math.max(0, page.offsetTop - 12 + Math.max(0, offset)), behavior: "auto" });
  jumpedTo(scroller, place.page);
  return true;
}
