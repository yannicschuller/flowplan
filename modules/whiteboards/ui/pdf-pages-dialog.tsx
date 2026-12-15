"use client";
// "Seiten auswählen" (#455): before a PDF goes onto the whiteboard (upload,
// drop, paste), which of its pages – all, ranges like "1-3, 7", or ticked
// in the thumbnails – and whether they come as one element with page
// buttons (limited to those pages) or as one element per page, side by
// side. The PDF is read on this device; nothing is uploaded before "Add".
// Thumbnails are drawn only when they scroll into view (large PDFs).
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useNearOnce } from "@/modules/ui/ui/observer-effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { loadPdfFile, renderPage, type PdfDocument } from "@/modules/ui/ui/pdf-loader";
import { formatPageRanges, parsePageRanges } from "@/modules/whiteboards/whiteboard-pdf-pages";

// One element per page: at most this many at once.
export const MAX_SEPARATE_PAGES = 50;
export type PdfPagesChoice = { pages: number[]; separate: boolean; doc: PdfDocument };

function Thumbnail({ doc, number, checked, onToggle }: { doc: PdfDocument; number: number; checked: boolean; onToggle: () => void }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNearOnce(canvas, {
    rootMargin: "300px 0px", initiallyNear: number <= 12, fallback: "skip", entries: "first",
  });
  const draw = useCallback(async () => {
    if (near && canvas.current) await renderPage(doc, number, canvas.current, 110);
  }, [doc, number, near]);
  useAbortableTask(draw, { onError: () => console.warn("Whiteboard PDF thumbnail unavailable") });
  return (
    <label className={`wb-pdf-pick-page display-grid cursor-pointer justify-items-center gap-1 rounded-[0.5rem] border-2 border-solid p-1 ${checked ? "border-primary bg-hover" : "border-transparent"}`}>
      <canvas className="w-27.5 min-h-15 bg-white ring-1 ring-border" ref={canvas} aria-hidden="true" />
      <span className="flex items-center gap-1 text-sm tabular-nums">
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={t(`Seite ${number}`, `Page ${number}`)} />
        {number}
      </span>
    </label>
  );
}

export function PdfPagesDialog({
  file,
  onClose,
  onAdd,
  onError,
}: {
  file: File;
  onClose: () => void;
  onAdd: (choice: PdfPagesChoice) => Promise<void> | void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [ranges, setRanges] = useState("");
  const [rangeError, setRangeError] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [busy, setBusy] = useState(false);
  // Handed over with "Add" (the board keeps it for the uploaded file);
  // otherwise freed on closing.
  const handed = useRef(false);
  const load = useCallback(async (signal: AbortSignal) => {
    const loaded = await loadPdfFile(file);
    const release = () => {
      loaded.loadingTask.destroy().catch(() => console.warn("Whiteboard PDF cleanup failed"));
    };
    if (signal.aborted) return release();
    signal.addEventListener("abort", () => {
      if (!handed.current) release();
    }, { once: true });
    setDoc(loaded);
    const all = Array.from({ length: loaded.numPages }, (_, i) => i + 1);
    setPicked(new Set(all));
    setRanges(formatPageRanges(all));
  }, [file]);
  useAbortableTask(load, {
    onError: () => {
      onError(t("Die PDF-Datei lässt sich nicht lesen.", "The PDF file cannot be read."));
      onClose();
    },
  });
  const count = doc?.numPages || 0;
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  const choose = (pages: Iterable<number>) => {
    const next = new Set(pages);
    setPicked(next);
    setRanges(formatPageRanges([...next]));
    setRangeError(false);
  };
  const list = [...picked].sort((a, b) => a - b);
  const tooMany = separate && list.length > MAX_SEPARATE_PAGES;
  return (
    <Modal
      open
      onClose={onClose}
      title={t("Seiten auswählen", "Choose pages")}
      subtitle={file.name}
      wide
      sheet
      actions={
        <>
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            type="button"
            className="button primary"
            disabled={!doc || !list.length || rangeError || tooMany || busy}
            onClick={async () => {
              if (!doc) return;
              setBusy(true);
              handed.current = true;
              const work = async () => {
                await onAdd({ pages: list, separate, doc });
              };
              await work().finally(() => {
                setBusy(false);
              });
            }}
          >
            {busy
              ? t("Wird hochgeladen …", "Uploading …")
              : list.length === 1
                ? t("1 Seite hinzufügen", "Add 1 page")
                : t(`${list.length} Seiten hinzufügen`, `Add ${list.length} pages`)}
          </button>
        </>
      }
    >
      {!doc ? (
        <p className="muted mx-0 mt-1.5 mb-2.5">{t("PDF wird gelesen …", "Reading PDF …")}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="font-semibold" htmlFor="wb-pdf-pick-ranges">{t("Seiten", "Pages")}</label>
            <input
              className="min-w-35 flex-1 aria-invalid:border-danger"
              id="wb-pdf-pick-ranges"
              value={ranges}
              placeholder={t("z. B. 1-3, 7", "e.g. 1-3, 7")}
              aria-invalid={rangeError}
              aria-describedby="wb-pdf-pick-help"
              onChange={(e) => {
                setRanges(e.target.value);
                const parsed = parsePageRanges(e.target.value, count);
                setRangeError(!parsed);
                if (parsed) setPicked(new Set(parsed));
              }}
            />
            <button type="button" className="button compact" onClick={() => choose(numbers)}>
              {t("Alle", "All")}
            </button>
            <button type="button" className="button compact" onClick={() => choose([])}>
              {t("Keine", "None")}
            </button>
          </div>
          <p id="wb-pdf-pick-help" className={`mx-0 mt-1.5 mb-2.5 ${rangeError ? "error text-sm-plus" : "muted"}`}>
            {rangeError
              ? t(`Bitte Seiten von 1 bis ${count} angeben, z. B. 1-3, 7.`, `Please give pages from 1 to ${count}, e.g. 1-3, 7.`)
              : t(`${list.length} von ${count} Seiten ausgewählt.`, `${list.length} of ${count} pages selected.`)}
          </p>
          <div className="display-grid max-h-[min(52vh,32.5rem)] grid-cols-[repeat(auto-fill,minmax(7.375rem,1fr))] gap-2.5 overflow-y-auto p-0.5" role="group" aria-label={t("Seiten der PDF", "Pages of the PDF")}>
            {numbers.map((n) => (
              <Thumbnail
                key={n}
                doc={doc}
                number={n}
                checked={picked.has(n)}
                onToggle={() => {
                  const next = new Set(picked);
                  if (next.has(n)) next.delete(n);
                  else next.add(n);
                  choose(next);
                }}
              />
            ))}
          </div>
          <fieldset className="mx-0 mt-3 mb-0 display-grid gap-1 border-0 border-none border-current p-0">
            <legend className="mb-1 font-semibold">{t("Auf dem Board", "On the board")}</legend>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="wb-pdf-mode" checked={!separate} onChange={() => setSeparate(false)} />
              {t("Ein Element mit Seitenwechsel", "One element with page buttons")}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="wb-pdf-mode" checked={separate} onChange={() => setSeparate(true)} />
              {t("Jede Seite als eigenes Element", "Each page as its own element")}
            </label>
            {tooMany && (
              <p className="error mx-0 mt-1.5 mb-2.5 text-sm-plus" role="alert">
                {t(`Höchstens ${MAX_SEPARATE_PAGES} Seiten als eigene Elemente.`, `At most ${MAX_SEPARATE_PAGES} pages as separate elements.`)}
              </p>
            )}
          </fieldset>
        </>
      )}
    </Modal>
  );
}
