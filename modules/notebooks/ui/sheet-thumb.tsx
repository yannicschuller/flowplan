"use client";
// The picture of a sheet in the side strip and the page overview: paper or
// PDF page with the ink on top, drawn once it comes near the visible area
// (a grid of 1000 sheets draws only what is seen), a ribbon when the sheet
// is bookmarked and its title under it.
import { memo, useRef } from "react";
import { useNearOnce } from "@/modules/ui/ui/observer-effects";
import { BookmarkSimple } from "@phosphor-icons/react";
import { InkLayer } from "./ink/ink-layer";
import { PaperSvg, PdfBackground } from "./paper";
import { PaperImageLayer } from "./custom-paper";
import { useFileSrc } from "./ink/ink-picture";
import type { InkDoc } from "@/modules/shared/ink/model";
import type { PageSize } from "@/modules/shared/ink/coords";
import type { PaperLayout } from "@/modules/shared/notebook-paper";
import type { NotebookSheet } from "@/modules/notebooks/notebook";

// Whether the element is (nearly) in view; once seen it stays drawn.
export function useSeen<T extends Element>(margin = "600px 0px") {
  const ref = useRef<T>(null);
  const seen = useNearOnce(ref, { rootMargin: margin, fallback: "show", entries: "first" });
  return [ref, seen] as const;
}

export const SheetPicture = memo(function SheetPicture({
  sheet,
  size,
  layout,
  dark,
  doc,
  width,
  label,
}: {
  sheet: Pick<NotebookSheet, "id" | "background">;
  size: PageSize;
  layout: PaperLayout | null;
  dark: boolean;
  doc: InkDoc;
  // CSS pixels the PDF page is drawn at.
  width: number;
  label: string;
}) {
  const [ref, seen] = useSeen<HTMLSpanElement>();
  const fileUrl = useFileSrc();
  return (
    <span ref={ref} className={`notebook-thumb-paper relative block overflow-hidden${dark ? " is-dark" : ""}`} style={{ aspectRatio: `${size.width} / ${size.height}` }}>
      {seen &&
        (sheet.background ? (
          <PdfBackground src={fileUrl(sheet.background.file)} page={sheet.background.page} width={width} eager />
        ) : layout ? (
          <>
            <PaperSvg layout={layout} />
            {layout.image && <PaperImageLayer image={layout.image} size={size} width={width} />}
          </>
        ) : null)}
      {seen && <InkLayer page={sheet.id} size={size} doc={doc} label={label} />}
    </span>
  );
});

// The ribbon of a bookmarked sheet (top right of its picture).
export function BookmarkRibbon({ label }: { label: string }) {
  return (
    <span className="notebook-ribbon absolute flex items-start justify-center w-fixed-20 h-fixed-26 pt-fixed-3 text-white [background:theme(--color-notebook-ribbon)] [clip-path:polygon(0_0,_100%_0,_100%_100%,_50%_78%,_0_100%)] pointer-events-none" title={label} aria-label={label} role="img">
      <BookmarkSimple size={16} weight="fill" />
    </span>
  );
}
