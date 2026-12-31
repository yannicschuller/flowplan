"use client";
// Shared by the PDF viewer, the side panel (pdf-annotations.tsx) and the
// stacked pages of a block (pdf-pages.tsx).
import { useEffect, useState } from "react";
import type { PageSize } from "@/lib/ink/coords";
import type { PdfDocument } from "./pdf-viewer";

// Page 1's size (PDF points), once the document is there: the pages not
// drawn yet take its proportions (#728) rather than a canvas's default
// 2:1, so the pages above a jump do not grow after it and pages coming
// near do not all grow at once. Most PDFs have one page size throughout.
// undefined while it is asked for, null when it could not be read.
export function useFirstPageSize(doc: PdfDocument | null): PageSize | null | undefined {
  const [size, setSize] = useState<{ doc: PdfDocument; size: PageSize | null } | null>(null);
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    doc
      .getPage(1)
      .then((page) => {
        const { width, height } = page.getViewport({ scale: 1 });
        if (alive) setSize({ doc, size: width > 0 && height > 0 ? { width, height } : null });
      })
      .catch(() => alive && setSize({ doc, size: null }));
    return () => {
      alive = false;
    };
  }, [doc]);
  if (!doc) return null;
  return size && size.doc === doc ? size.size : undefined;
}
