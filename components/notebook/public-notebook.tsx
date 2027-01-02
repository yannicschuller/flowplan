"use client";
// A notebook on a published or shared page, read-only: sheets as SVG
// pictures drawn on the server (paper and ink, lib/ink-export.ts); sheets
// with an imported PDF page draw that page here (pdf.js) under the ink.
import { Fragment, useEffect, useRef, useState } from "react";
import { PdfBackground } from "./paper";

export type PublicSheet = {
  id: string;
  label: string;
  // The typed text, for screen readers.
  text?: string;
  width: number;
  height: number;
  // Paper and ink (sheets without PDF).
  svg?: string;
  // The PDF page under the ink.
  background?: { src: string; page: number };
  ink?: string;
};

// Up to this many PDF pages stay drawn once they were: the browser's print
// has what was scrolled through. More would fill a tablet's memory.
const KEPT_PAGES = 10;

function PdfSheet({ sheet, keep }: { sheet: PublicSheet; keep: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Not a picture as a whole: the text of the page stays readable.
  return (
    <div ref={box} className="public-notebook-sheet" role="group" aria-label={sheet.label} style={{ aspectRatio: `${sheet.width} / ${sheet.height}` }}>
      {width > 0 && sheet.background && <PdfBackground src={sheet.background.src} page={sheet.background.page} width={width} keep={keep} text />}
      {sheet.text && <p className="sr-only">{sheet.text}</p>}
      {sheet.ink && <div className="public-notebook-ink" dangerouslySetInnerHTML={{ __html: sheet.ink }} />}
    </div>
  );
}

export function PublicNotebook({ sheets, label }: { sheets: PublicSheet[]; label: string }) {
  const keep = sheets.filter((sheet) => sheet.background).length <= KEPT_PAGES;
  return (
    <section className="public-notebook" aria-label={label}>
      {sheets.map((sheet) =>
        sheet.background ? (
          <PdfSheet key={sheet.id} sheet={sheet} keep={keep} />
        ) : (
          <Fragment key={sheet.id}>
            <div
              className="public-notebook-sheet"
              role="img"
              aria-label={sheet.label}
              style={{ aspectRatio: `${sheet.width} / ${sheet.height}` }}
              dangerouslySetInnerHTML={{ __html: sheet.svg || "" }}
            />
            {sheet.text && <p className="sr-only">{sheet.text}</p>}
          </Fragment>
        ),
      )}
    </section>
  );
}
