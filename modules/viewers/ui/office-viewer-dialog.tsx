"use client";
// The content preview of presentations and text documents (#562), opened
// by openOffice() through OfficeViewerHost (modules/viewers/ui/office-viewer.tsx)
// and loaded on first use. Read-only: the content comes as plain text and
// picture names from the preview route (modules/viewers/office-preview.ts) and is
// shown as React text, never as HTML. A presentation shows one slide at a
// time – title, paragraphs with their list levels, tables, pictures and
// the speaker notes (folded) – with buttons, arrow keys and, on touch
// screens, a swipe to the next or previous one; on wide screens a list of
// the slides beside it. A text document is one scrolling page of headings,
// paragraphs, lists, tables and pictures. Neither keeps the layout, which
// the note under the bar says. Indents are classes (no style attributes,
// proxy.ts).
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { CaretLeft, CaretRight, DownloadSimple, FileDoc, FilePpt, ImageBroken, Info, X } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { OfficeEditLink } from "@/modules/files/ui/office-edit-link";
import { useViewerDialog } from "@/modules/ui/ui/use-viewer-dialog";
import { localeTag } from "@/modules/i18n/i18n";
import { isPresentationKind, listNumbers, officeImageUrl, officeKindOf, officePreviewUrl, type OfficeBlock, type OfficePreview } from "@/modules/files/office-files";
import { cn } from "@/modules/ui/cn";
import { ViewerBar, ViewerDialog, ViewerMessage, ViewerNote, ViewerProblem, ViewerStage, ViewerTool, previewProblem, type PreviewProblem } from "@/modules/ui/ui/viewer-parts";

type State =
  | { status: "loading" }
  | { status: "ready"; data: OfficePreview }
  // text: the server's reason for a file the preview does not show (a
  // password-protected Pages file, #799).
  | { status: PreviewProblem; text?: string };

const BULLETS = ["•", "◦", "▪"];

// Sizes and spaces in em: of the slide's text or of the page's. List levels
// are classes, never style attributes (`office-level-<n>` stays as a hook for
// the tests); on a slide the levels below the first are smaller.
const HEADING = ["text-[1.75em]", "text-[1.4em]", "text-[1.2em]", "text-[1.05em]", "text-[1.05em]", "text-[1.05em]"];
const LEVEL = [
  "office-level-0 ml-0",
  "office-level-1 ml-[1.5em] max-sm:ml-[1em]",
  "office-level-2 ml-[3em] max-sm:ml-[2em]",
  "office-level-3 ml-[4.5em] max-sm:ml-[3em]",
  "office-level-4 ml-[6em] max-sm:ml-[3em]",
  "office-level-5 ml-[7.5em] max-sm:ml-[3em]",
  "office-level-6 ml-[7.5em] max-sm:ml-[3em]",
  "office-level-7 ml-[7.5em] max-sm:ml-[3em]",
  "office-level-8 ml-[7.5em] max-sm:ml-[3em]",
];
// A page or slide: a card on the stage.
const SHEET = "box-border mx-auto my-0 border border-border rounded-[0.75rem] bg-surface text-foreground shadow-page wrap-anywhere";

function Picture({ src }: { src: string }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <p className="flex items-center gap-1.5 my-[0.6em] mx-0 text-secondary-text text-md">
        <ImageBroken size={18} aria-hidden /> {t("Dieses Bild kann die Vorschau nicht zeigen.", "The preview cannot show this picture.")}
      </p>
    );
  return <img className="office-image block max-w-full max-h-105 my-[0.6em] mx-auto rounded-[0.375rem] object-contain" src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

function Blocks({ blocks, src, slide }: { blocks: OfficeBlock[]; src: string; slide?: boolean }) {
  const numbers = listNumbers(blocks);
  return (
    <>
      {blocks.map((block, i) => {
        if (block.type === "heading") {
          const Tag = (["h2", "h3", "h4", "h5", "h6", "h6"] as const)[Math.min(5, Math.max(0, block.level - 1))];
          return (
            <Tag key={i} className={cn("mt-[1.1em] mx-0 mb-[0.4em] leading-tight first:mt-0", HEADING[block.level - 1] ?? HEADING[5])}>
              {block.text}
            </Tag>
          );
        }
        if (block.type === "paragraph") {
          const level = Math.min(8, Math.max(0, block.level));
          // `office-paragraph` and `office-item` stay as hooks for the tests.
          const paragraph = cn("office-paragraph mt-0 mr-0 mb-[0.55em] whitespace-pre-wrap", slide && "mb-[0.25em]", LEVEL[level], slide && level > 0 && "text-[0.9em]");
          if (!block.list)
            return (
              <p key={i} className={paragraph}>
                {block.text}
              </p>
            );
          return (
            <p key={i} className={cn(paragraph, "office-item flex gap-[0.55em]")}>
              <span className="flex-none min-w-[0.9em] text-secondary-text tabular-nums text-right" aria-hidden>
                {block.list === "number" ? `${numbers[i] ?? 1}.` : BULLETS[block.level % BULLETS.length]}
              </span>
              <span className="min-w-0">{block.text}</span>
            </p>
          );
        }
        if (block.type === "table") {
          const columns = Math.max(...block.rows.map((row) => row.length));
          return (
            <div key={i} className="max-w-full mt-[0.4em] mx-0 mb-[0.9em] overflow-x-auto">
              <table className="office-table border-collapse text-[0.85em] leading-snug">
                <tbody>
                  {block.rows.map((row, r) => (
                    <tr key={r}>
                      {Array.from({ length: columns }, (_, c) => (
                        <td key={c} className={cn("min-w-15 py-1.5 px-2.5 border border-border align-top whitespace-pre-wrap", r === 0 && "bg-table-head font-semibold")}>
                          {row[c]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return <Picture key={i} src={officeImageUrl(src, block.image)} />;
      })}
    </>
  );
}

export default function OfficeViewerDialog({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  const t = useT();
  const locale = localeTag(useLocale());
  const name = title || "Office";
  const kind = officeKindOf(name);
  const presentation = isPresentationKind(kind);
  const [state, setState] = useState<State>({ status: "loading" });
  const [index, setIndex] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const outline = useRef<HTMLElement>(null);

  const loadPreview = useCallback(async (signal: AbortSignal): Promise<State> => {
    const response = await fetch(officePreviewUrl(src), { credentials: "same-origin", signal });
    if (!response.ok) {
      const status = response.status;
      if (status !== 415) return { status: previewProblem(status) };
      let problem;
      try {
        problem = await response.json();
      } catch {
        return { status: previewProblem(status) };
      }
      const message = String(problem?.error ?? "");
      return message ? { status: "failed", text: message } : { status: previewProblem(status) };
    }
    const data: OfficePreview = await response.json();
    return { status: "ready", data };
  }, [src]);
  useAbortableTask(loadPreview, {
    onSuccess: setState,
    onError: () => setState({ status: "failed" }),
  });

  const data = state.status === "ready" ? state.data : null;
  const slides = data?.slides ?? null;
  const count = slides?.length ?? 0;
  const go = (to: number) => setIndex(Math.min(Math.max(0, count - 1), Math.max(0, to)));

  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") return onClose();
    if (!count) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true]")) return;
    if (event.key === "Home") go(0);
    else if (event.key === "End") go(count - 1);
    else if (event.key === "ArrowRight" || event.key === "PageDown") go(index + 1);
    else if (event.key === "ArrowLeft" || event.key === "PageUp") go(index - 1);
    else return;
    event.preventDefault();
  });
  // A new slide starts at its top, and its entry in the list stays in view.
  useLayoutSync(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    outline.current?.querySelector<HTMLElement>(`li:nth-child(${index + 1}) [aria-current=true]`)?.scrollIntoView?.({ block: "nearest" });
  }, [index]);

  // A swipe sideways on a touch screen: the next or previous slide.
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const down = (event: ReactPointerEvent) => {
    if (event.pointerType === "mouse") return;
    swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };
  const up = (event: ReactPointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x,
      dy = event.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(index + (dx < 0 ? 1 : -1));
  };

  const number = (n: number) => n.toLocaleString(locale);
  const slide = slides?.[Math.min(index, Math.max(0, count - 1))];
  const format = kind ? kind.toUpperCase() : "";

  return (
    <ViewerDialog label={name} dialogRef={dialog}>
      <ViewerBar icon={presentation ? <FilePpt size={20} aria-hidden /> : <FileDoc size={20} aria-hidden />} name={name} format={format}>
        <OfficeEditLink src={src} name={name} className="viewer3d-tool is-labelled office-edit-tool" view />
        <a className="icon-button" href={src} download={name} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
          <DownloadSimple size={18} />
        </a>
        <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </ViewerBar>
      {data && (
        <ViewerNote>
          <Info size={16} aria-hidden />
          <span>
            {t("Inhaltsvorschau – nicht das genaue Layout. Das Original bekommst du mit dem Download.", "Content preview – not the exact layout. Download the file for the original.")}
            {data.truncated &&
              ` ${t("Die Datei ist sehr umfangreich, gezeigt wird nur der Anfang.", "The file is very large; only its beginning is shown.")}`}
          </span>
        </ViewerNote>
      )}
      {/* A presentation: one slide at a time on a card in the proportions of
          a slide (taller when its text needs it), the list of slides beside
          it on wide screens, the pager below. A text document: one scrolling
          page. `office-slide`, `office-page`, `office-notes`, `office-table`,
          `office-image` and `office-pager(-count)` stay as hooks for the tests. */}
      <ViewerStage plain>
        {slides && count > 0 && slide && (
          <div className="absolute inset-0 flex">
            <nav className="grow-0 shrink-0 basis-60 overflow-y-auto overscroll-contain border-r border-r-border bg-surface office-narrow:hidden" aria-label={t("Folien", "Slides")} ref={outline}>
              <ol className="m-0 p-2 list-none">
                {slides.map((s, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className="flex items-baseline justify-start gap-2.5 w-full py-1.75 px-2.5 rounded-[0.5rem] bg-transparent text-secondary-text text-md leading-snug text-left cursor-pointer [&:hover:not([aria-current=true])]:bg-hover [&:hover:not([aria-current=true])]:text-foreground aria-[current=true]:bg-blue-light aria-[current=true]:text-accent-strong aria-[current=true]:font-semibold focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2"
                      aria-current={i === index}
                      onClick={() => go(i)}
                    >
                      <span className="grow-0 shrink-0 basis-5.5 tabular-nums text-right">{number(i + 1)}</span>
                      <span className="line-clamp-2 min-w-0 wrap-anywhere">{s.title || t(`Folie ${number(i + 1)}`, `Slide ${number(i + 1)}`)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
            {/* A sideways swipe turns the slide; scrolling stays vertical. */}
            <div
              className="relative inset-0 flex-1 min-w-0 overflow-auto overscroll-contain pt-7 px-6 pb-10 touch-pan-y touch-pinch-zoom focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2 max-sm:pt-3.5 max-sm:px-3 max-sm:pb-6"
              ref={scroller}
              role="region"
              tabIndex={0}
              onPointerDown={down}
              onPointerUp={up}
              onPointerCancel={() => (swipe.current = null)}
              aria-label={t("Folie", "Slide")}
            >
              <article
                className={cn(SHEET, "office-slide flex flex-col gap-1.5 w-full max-w-230 aspect-video py-10 px-12 text-[1.125rem] leading-normal max-sm:aspect-auto max-sm:min-h-[56%] max-sm:py-5 max-sm:px-4.5 max-sm:text-lg")}
                aria-roledescription={t("Folie", "Slide")}
                aria-label={t(`Folie ${number(index + 1)} von ${number(count)}`, `Slide ${number(index + 1)} of ${number(count)}`)}
              >
                {slide.title && <h2 className="mt-0 mx-0 mb-3 text-[1.75rem] leading-tight max-sm:text-[1.3125rem]">{slide.title}</h2>}
                <Blocks blocks={slide.blocks} src={src} slide />
                {!slide.title && !slide.blocks.length && <p className="m-auto text-secondary-text text-lg">{t("Diese Folie enthält keinen Text.", "This slide has no text.")}</p>}
              </article>
              {slide.notes.length > 0 && (
                <details
                  className="office-notes box-border max-w-230 mt-4 mx-auto mb-0 py-2.5 px-4 border border-border rounded-md bg-surface text-base leading-normal"
                  open={notesOpen}
                  onToggle={(e) => setNotesOpen(e.currentTarget.open)}
                >
                  <summary className="text-secondary-text font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 focus-visible:rounded-[0.25rem]">{t("Notizen", "Notes")}</summary>
                  {slide.notes.map((note, i) => (
                    <p key={i} className="mt-2 mx-0 mb-0 whitespace-pre-wrap">
                      {note}
                    </p>
                  ))}
                </details>
              )}
            </div>
          </div>
        )}
        {slides && count === 0 && <ViewerMessage>{t("Diese Präsentation hat keine Folien.", "This presentation has no slides.")}</ViewerMessage>}
        {data?.blocks && (
          <div
            className="absolute inset-0 overflow-auto overscroll-contain pt-7 px-6 pb-10 touch-pan-y touch-pinch-zoom focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2 max-sm:pt-3.5 max-sm:px-3 max-sm:pb-6"
            ref={scroller}
            role="region"
            tabIndex={0}
            aria-label={t("Dokument", "Document")}
          >
            <article className={cn(SHEET, "office-page max-w-195 py-12 px-14 text-lg leading-relaxed max-sm:py-5.5 max-sm:px-4.5")}>
              <Blocks blocks={data.blocks} src={src} />
              {!data.blocks.length && <p className="m-auto text-secondary-text text-lg">{t("Dieses Dokument ist leer.", "This document is empty.")}</p>}
            </article>
          </div>
        )}
        {state.status === "loading" && <ViewerMessage role="status">{t("Vorschau wird geladen …", "Loading preview …")}</ViewerMessage>}
        {state.status !== "loading" && state.status !== "ready" && (
          <ViewerProblem
            problem={state.status}
            text={state.text ?? (state.status === "unreadable" ? t("Die Datei konnte nicht gelesen werden. Du kannst sie herunterladen.", "The file could not be read. You can download it.") : undefined)}
            src={src}
            name={name}
          />
        )}
      </ViewerStage>
      {slides && count > 0 && (
        <footer className="office-pager flex shrink-0 items-center justify-center gap-3.5 min-h-12 py-1 px-3 border-t border-t-border bg-surface max-sm:min-h-13">
          <ViewerTool className="max-sm:min-w-11 max-sm:min-h-10" onClick={() => go(index - 1)} disabled={index === 0} aria-label={t("Vorherige Folie", "Previous slide")} title={t("Vorherige Folie (←)", "Previous slide (←)")}>
            <CaretLeft size={18} aria-hidden />
          </ViewerTool>
          <span className="office-pager-count min-w-18 text-foreground text-base tabular-nums text-center" role="status" aria-label={t(`Folie ${number(index + 1)} von ${number(count)}`, `Slide ${number(index + 1)} of ${number(count)}`)}>
            {number(index + 1)} / {number(count)}
          </span>
          <ViewerTool className="max-sm:min-w-11 max-sm:min-h-10" onClick={() => go(index + 1)} disabled={index >= count - 1} aria-label={t("Nächste Folie", "Next slide")} title={t("Nächste Folie (→)", "Next slide (→)")}>
            <CaretRight size={18} aria-hidden />
          </ViewerTool>
        </footer>
      )}
    </ViewerDialog>
  );
}
