"use client";
// The text of a PDF page for screen readers, beside the canvas it is drawn
// on. Mounted once the page is near, so that a long PDF is not read whole.
import { memo, useEffect, useState } from "react";
import { loadPdf, pageText } from "./pdf-document";
import { type PdfDocument } from "./pdf-viewer";
import { useT } from "./i18n";

// `source`: the file's address, or the document already open.
// `sayEmpty`: tells when there is no text (a scan).
export const PdfPageText = memo(function PdfPageText({ source, page, sayEmpty = false }: { source: string | PdfDocument; page: number; sayEmpty?: boolean }) {
  const t = useT();
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setText(null);
    Promise.resolve(typeof source === "string" ? loadPdf(source) : source)
      .then((doc) => pageText(doc, page))
      .then((found) => alive && setText(found))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [source, page]);
  if (text === null || (!text && !sayEmpty)) return null;
  return <p className="sr-only">{text || t("Diese Seite enthält keinen Text.", "This page has no text.")}</p>;
});
