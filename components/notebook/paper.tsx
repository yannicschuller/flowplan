"use client";
// What lies under the ink of a notebook sheet: the paper (lines, grid, dots
// … as SVG in points, lib/notebook-paper.ts) or a page of an imported PDF
// (pdf.js, drawn while the sheet is near the visible area).
import { memo, useRef, useState } from "react";
import { paperSvg, type PaperLayout } from "@/lib/notebook-paper";
import { thumbLayout, type PaperThumb } from "@/lib/notebook-paper-thumb";
import { useNear, usePageCanvas } from "../pdf-canvas";
import { PdfPageText } from "../pdf-page-text";

// `thumb`: drawn small (lib/notebook-paper-thumb.ts) – lines keep a minimum
// width on the screen, optionally only the top left part is shown.
export const PaperSvg = memo(function PaperSvg({ layout, className = "notebook-paper", thumb }: { layout: PaperLayout; className?: string; thumb?: PaperThumb }) {
  const small = thumb ? thumbLayout(layout, thumb) : null;
  return (
    <svg
      className={className}
      viewBox={small ? small.viewBox : `0 0 ${layout.width} ${layout.height}`}
      preserveAspectRatio={small ? "xMinYMin slice" : "none"}
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: paperSvg(small ? small.layout : layout) }}
    />
  );
});

// Page `page` of the PDF at `src`, `width` CSS pixels wide, while it is near
// the visible area (pdf-canvas.ts). `text`: with its text for screen readers
// (not for thumbnails). `keep`: once drawn it stays, also when far away (the
// first sheet and short notebooks: a print of the page shows what is drawn).
export function PdfBackground({ src, page, width, eager = false, text = false, keep = false }: { src: string; page: number; width: number; eager?: boolean; text?: boolean; keep?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const near = useNear(canvas, "900px 0px", eager);
  const [visible, setVisible] = useState(near);
  if (near && !visible) setVisible(true);
  usePageCanvas(canvas, { source: src, page, width, near: near || (keep && visible), atOnce: eager, onFail: () => setFailed(true) });
  return (
    <>
      <canvas ref={canvas} className={`notebook-pdf${failed ? " is-failed" : ""}`} aria-hidden="true" />
      {text && visible && <PdfPageText source={src} page={page} />}
    </>
  );
}
