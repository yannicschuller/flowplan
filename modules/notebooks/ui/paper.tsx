"use client";
// What lies under the ink of a notebook sheet: the paper (lines, grid, dots
// … as SVG in points, modules/shared/notebook-paper.ts) or a page of an imported PDF
// (pdf.js, drawn once the sheet comes near the visible area).
import { memo, useCallback, useRef, useState } from "react";
import { useNearOnce } from "@/modules/ui/ui/observer-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { paperSvg, type PaperLayout } from "@/modules/shared/notebook-paper";
import { thumbLayout, type PaperThumb } from "@/modules/notebooks/notebook-paper-thumb";
import { loadPdf, renderPage } from "@/modules/ui/ui/pdf-loader";

// `thumb`: drawn small (modules/notebooks/notebook-paper-thumb.ts) – lines keep a minimum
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

// Page `page` of the PDF at `src`, `width` CSS pixels wide.
export function PdfBackground({ src, page, width, eager = false }: { src: string; page: number; width: number; eager?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const visible = useNearOnce(canvas, { rootMargin: "900px 0px", initiallyNear: eager, fallback: "skip", entries: "first" });
  const [failed, setFailed] = useState(false);
  const draw = useCallback(async (signal: AbortSignal) => {
    if (!visible || !canvas.current || width <= 0) return;
    // Drawn aside and copied over when done: after a zoom the page shown
    // before stays (stretched) until the sharp one is there, no blank flash.
    const aside = document.createElement("canvas");
    const render = async () => {
      const doc = await loadPdf(src);
      if (signal.aborted) return;
      await renderPage(doc, page, aside, width);
      const el = canvas.current;
      if (signal.aborted || !el || !aside.width) return;
      el.width = aside.width;
      el.height = aside.height;
      el.getContext("2d")?.drawImage(aside, 0, 0);
    };
    await render().finally(() => {
      aside.width = aside.height = 0;
    });
  }, [src, page, width, visible]);
  useAbortableTask(draw, { onError: () => setFailed(true) });
  return <canvas ref={canvas} className={`notebook-pdf${failed ? " is-failed" : ""}`} aria-hidden="true" />;
}
