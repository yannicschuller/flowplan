"use client";
// Clickable links and the outline of a PDF (#813, modules/shared/pdf-links.ts): the
// link areas over a page – transparent, placed from the annotations'
// rectangles through custom properties – and the contents list. Used by
// the PDF viewer and side panel (modules/pdf/ui) and by notebooks made
// from a PDF (modules/notebooks/ui/notebook-view.tsx). An internal
// link jumps (`onPlace`); an external one asks first ("Link öffnen:
// example.com?") and opens in a new tab without the opener or referrer.
// Loaded with the viewer, the side panel and the notebook view.
import { useNearOnce } from "./observer-effects";
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "./use-abortable-task";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { useFileContent } from "./file-content";
import { loadPdf, type PdfDocument } from "@/modules/ui/ui/pdf-loader";
import { LinkQuestion } from "@/modules/ui/ui/link-question";
import { isPlace, linkLabel, pageLinks, pdfOutline, type PdfLink, type PdfOutlineItem, type PdfPlace } from "@/modules/shared/pdf-links";

const asDoc = (doc: PdfDocument) => doc;

// The contents beside the pages (the viewer, the side panel): a list over
// them on narrow screens.
export const PDF_CONTENTS = cn(
  "absolute top-0 bottom-0 left-0 z-5 w-[min(20rem,calc(100%-3rem))] overflow-auto overscroll-contain border-r border-r-border bg-background text-foreground shadow-pdf-contents",
);
// The padding of an outline item by its level (0–5), past the first.
const OUTLINE_INDENT = ["", "pl-7", "pl-10.5", "pl-14", "pl-17.5", "pl-17.5"];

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
  const readOutline = useCallback(async () => (doc ? { doc, items: await outlineOf(doc) } : null), [doc]);
  useAbortableTask(readOutline, {
    onSuccess: (read) => {
      if (read) setOutline(read);
    },
    onError: console.error,
  });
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
  const readLinks = useCallback(async () => (doc ? linksOf(doc, page) : null), [doc, page]);
  useAbortableTask(readLinks, {
    onSuccess: (found) => {
      if (found) setLinks(found);
    },
    onError: console.error,
  });
  const close = () => setAsking(null);
  const shown = links.filter((link) => !isPlace(link.target) || !reachable || reachable(link.target.page));
  if (!shown.length) return null;
  return (
    <div className={cn("pdf-links ink-ui pointer-events-none absolute inset-0", active && "is-active", className)} data-pdf-links={page}>
      {shown.map((link, i) => {
        const target = link.target;
        const label = isPlace(target) ? t(`Zu Seite ${target.page}`, `To page ${target.page}`) : t(`Link öffnen: ${linkLabel(target.url)}`, `Open link: ${linkLabel(target.url)}`);
        return (
          <button
            key={i}
            type="button"
            ref={(el) => placeLink(el, link)}
            className={cn(
              "pdf-link absolute top-(--pdf-link-y) left-(--pdf-link-x) m-0 h-(--pdf-link-h) w-(--pdf-link-w) cursor-pointer rounded-[0.1875rem] border-none p-0 [background:transparent] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
              active
                ? "pointer-events-auto hover:bg-pdf-link-hover hover:bg-position-[initial] hover:shadow-pdf-link touch-hover:bg-pdf-link-hover touch-hover:bg-position-[initial] touch-hover:shadow-pdf-link"
                : "pointer-events-none",
              !isPlace(target) && "is-external",
            )}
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
  const near = useNearOnce(anchor, { rootMargin: "600px 0px", fallback: "skip", entries: "first" });
  const load = useCallback(async () => (near ? loadPdf(src) : null), [near, src]);
  useAbortableTask(load, {
    revision: useFileContent(src),
    onSuccess: (loaded) => {
      if (loaded) setDoc(loaded);
    },
    onError: () => {
      if (navigator.onLine) console.debug("PDF links unavailable");
    },
  });
  return (
    <>
      <div ref={anchor} className="pointer-events-none absolute inset-0" aria-hidden="true" />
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
    <nav aria-label={label}>
      <ul className="m-0 list-none px-0 py-2">
        {items.map((item, i) => (
          <li key={i}>
            <button
              type="button"
              className={cn(
                "flex w-full cursor-pointer items-baseline gap-2.5 px-3.5 py-1.75 text-left text-base leading-[1.35]",
                OUTLINE_INDENT[Math.min(item.level, 5)],
                i === marked ? "bg-surface bg-position-[initial] font-semibold" : "hover:bg-hover hover:bg-position-[initial] touch-hover:bg-hover touch-hover:bg-position-[initial]",
                item.level === 0 && "font-semibold",
              )}
              aria-current={i === marked ? "location" : undefined}
              onClick={() => onPick(item)}
            >
              <span className="min-w-0 flex-1 wrap-anywhere">{item.title}</span>
              <span className="text-sm text-muted-foreground tabular-nums" aria-hidden="true">
                {item.page}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
