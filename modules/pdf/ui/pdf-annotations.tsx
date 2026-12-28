"use client";
// What the PDF viewer (pdf-viewer-dialog.tsx) and the PDF side panel
// (pdf-panel.tsx, #392) share: the pages drawn near the visible area, and
// the annotations ("Anmerken") – the ink of the PDF (modules/pdf/ink-store.ts,
// `<file>/ink`), loaded with the PDF, saved as versions, editable for who
// may edit the page the file belongs to (not in encrypted spaces or on
// locked pages: the server says `canEdit`). Both show the same annotations;
// there is no second store.
import { formatDateTime } from "@/modules/ui/clock";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Check, ClockCounterClockwise, FloppyDisk, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { errorMessage } from "@/modules/platform/error-message";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useNearOnce } from "@/modules/ui/ui/observer-effects";
import { api, ApiError, downloadBlob } from "@/modules/ui/ui/ui";
import { InkLayer } from "@/modules/notebooks/ui/ink/ink-layer";
import { InkToolbar } from "@/modules/notebooks/ui/ink/ink-toolbar";
import { useMenuPlacement } from "@/modules/notebooks/ui/ink/menu-placement";
import { useInkEditor, type InkEditor } from "@/modules/notebooks/ui/ink/use-ink-editor";
import { convertSelection } from "@/modules/notebooks/ui/ink/convert";
import { fileSubAddress } from "@/modules/shared/file-address";
import { fileIdOf } from "@/modules/shared/file-cells";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { fileContentChanged, useFileContent } from "@/modules/ui/ui/file-content";
import { PDF_INK_EVENT, renderPage, type PdfDocument } from "@/modules/ui/ui/pdf-loader";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import type { PageSize } from "@/modules/shared/ink/coords";
import type { PdfPlace } from "@/modules/shared/pdf-links";
import { emptyInk, hasInk, parseInk, type InkDoc } from "@/modules/shared/ink/model";
import { moduleShown } from "@/modules/feature-modules/feature-modules-client";
import { recognitionAvailable, recognitionId, recognitionRequest, recognizeInk } from "@/modules/notebooks/ink/recognition";

// What the pages need to show ink and, while annotating, to take it.
export type PageInk = {
  editor: InkEditor;
  editing: boolean;
  show: boolean;
  // The size of a page once known (recognition needs it).
  onSize: (page: string, size: PageSize) => void;
  // "Convert to text" where the device recognises handwriting.
  convert?: (size: PageSize) => void;
};

const loadPdfExport = () => import("@/modules/notebooks/ink/pdf-export");
const aspectOf = (size: PageSize | null | undefined) => (size ? `${size.width} / ${size.height}` : undefined);

// Page 1's size (PDF points), once the document is there: the pages not
// drawn yet take its proportions (#728) rather than a canvas's default
// 2:1, so the pages above a jump do not grow after it and pages coming
// near do not all grow at once. Most PDFs have one page size throughout.
// undefined while it is asked for, null when it could not be read.
export function useFirstPageSize(doc: PdfDocument | null): PageSize | null | undefined {
  const [size, setSize] = useState<{ doc: PdfDocument; size: PageSize | null } | null>(null);
  const readSize = useCallback(async () => {
    if (!doc) return null;
    const page = await doc.getPage(1);
    const { width, height } = page.getViewport({ scale: 1 });
    return { doc, size: width > 0 && height > 0 ? { width, height } : null };
  }, [doc]);
  useAbortableTask(readSize, {
    onSuccess: (result) => { if (result) setSize(result); },
    onError: () => { if (doc) setSize({ doc, size: null }); },
  });
  if (!doc) return null;
  return size && size.doc === doc ? size.size : undefined;
}

// One page; drawn once it comes near the visible area. The ink lies over
// it in page units (PDF points), whatever the zoom. `overlay` lies above
// the ink (the panel's region lasso).
export function ViewerPage({
  doc,
  number,
  width,
  ink,
  overlay,
  placeholder,
}: {
  doc: PdfDocument;
  number: number;
  width: number;
  ink: PageInk;
  overlay?: (size: PageSize) => ReactNode;
  // The proportions until the page's own are known (useFirstPageSize).
  placeholder?: PageSize | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const visible = useNearOnce(canvas, { rootMargin: "800px 0px", initiallyNear: number <= 2, fallback: "skip", entries: "first" });
  const [size, setSize] = useState<PageSize | null>(null);
  const draw = useCallback(async (signal: AbortSignal) => {
    if (!visible || !canvas.current) return;
    // Drawn aside and copied over when done: after a zoom the page shown
    // before stays (stretched) until the sharp one is there, no blank flash.
    const aside = document.createElement("canvas");
    const render = async () => {
      await renderPage(doc, number, aside, width);
      const el = canvas.current;
      if (signal.aborted || !el || !aside.width) return;
      el.width = aside.width;
      el.height = aside.height;
      el.getContext("2d")?.drawImage(aside, 0, 0);
    };
    await render().finally(() => {
      aside.width = aside.height = 0;
    });
  }, [doc, number, width, visible]);
  useAbortableTask(draw, { onError: () => console.warn("PDF page rendering failed") });
  // The page size (for the ink) once the page comes near: large PDFs do
  // not load every page up front.
  const { onSize } = ink;
  const measure = useCallback(async () => {
    if (!visible) return null;
    const page = await doc.getPage(number);
    const { width, height } = page.getViewport({ scale: 1 });
    return { width, height };
  }, [doc, number, visible]);
  useAbortableTask(measure, {
    onSuccess: (measured) => {
      if (!measured) return;
      setSize(measured);
      onSize(String(number), measured);
    },
    onError: () => console.warn("PDF page dimensions unavailable"),
  });
  return (
    <div className="pdf-page-wrap relative max-w-none shrink-0 leading-[0]" data-page={number} style={{ width }}>
      <canvas
        ref={canvas}
        className="pdf-page block h-auto w-full max-w-none shrink-0 bg-white shadow-pdf-page [.pdf-panel_&]:shadow-pdf-sheet"
        data-page={number}
        style={{ width, aspectRatio: aspectOf(size ?? placeholder) }}
      />
      {size && ink.show && (
        <InkLayer
          page={String(number)}
          size={size}
          editor={ink.editor}
          editing={ink.editing}
          onConvert={ink.convert ? () => ink.convert!(size) : undefined}
        />
      )}
      {size && overlay?.(size)}
    </div>
  );
}

export type InkVersion = { version: number; by: string | null; at: number; items: number };
export type PdfNoticeText = { text: string; error?: boolean };

// The annotations of one PDF: loading, saving (with conflicts kept as a
// version), versions, handwriting recognition for search, the PDF with the
// ink drawn in.
export function usePdfAnnotations(src: string, title: string, annotating: boolean) {
  const t = useT();
  const editor = useInkEditor(emptyInk(), { active: annotating });
  const inkUrl = fileSubAddress(src, "/ink");
  const { reset } = editor;
  // Another version of the PDF (#1659) is shown once nothing is being written
  // on this one (a save on the earlier one is refused, modules/pdf/ink-store.ts); what
  // is unsaved stays on the pages it was drawn on until it is given up.
  const latest = useFileContent(src);
  const [content, setContent] = useState(latest);
  const outdated = content !== latest;
  if (outdated && !annotating && !editor.dirty) setContent(latest);
  // Loaded with the PDF; null until then.
  const [ink, setInk] = useState<{ version: number; canEdit: boolean; fileVersion?: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<PdfNoticeText | null>(null);
  const [versions, setVersions] = useState<InkVersion[] | null>(null);
  const inkRef = useRef(ink);
  // Said as soon as it is known, not only with the next save.
  const stranded = outdated && editor.dirty;
  const [told, setTold] = useState(false);
  if (stranded !== told) {
    setTold(stranded);
    if (stranded) setNotice({ text: t("Die Datei hat inzwischen eine neue Version. Deine Anmerkungen gehören zur vorigen – öffne die Datei neu.", "The file has a new version by now. Your annotations belong to the previous one – open the file again."), error: true });
  }
  const [canRecognize, setCanRecognize] = useState(false);
  const loadInk = useCallback(
    async (signal: AbortSignal) =>
      // Decrypted on this device (#1662): the server has no annotations of it.
      src.startsWith("blob:") ? null : await api<{ doc: InkDoc; version: number; canEdit: boolean; fileVersion?: number }>(inkUrl, undefined, {}, signal),
    [src, inkUrl],
  );
  useAbortableTask(loadInk, {
    revision: content,
    onStart: () => setCanRecognize(recognitionAvailable()),
    onSuccess(data) {
      if (!data) {
        inkRef.current = { version: 0, canEdit: false };
        setInk(inkRef.current);
        return;
      }
      // Hidden for this person (#836): no "Anmerken" for a PDF without
      // annotations; ones that exist stay editable.
      const doc = parseInk(data.doc);
      reset(doc);
      inkRef.current = { version: data.version, canEdit: data.canEdit && (moduleShown("pdf") || hasInk(doc)), fileVersion: data.fileVersion };
      setInk(inkRef.current);
    },
    // Without ink (older server, no access to it) the PDF still shows.
    onError() {
      inkRef.current = { version: 0, canEdit: false };
      setInk(inkRef.current);
    },
  });

  // In the app: the handwriting of changed pages recognised on the device,
  // its text saved with the ink for search (modules/notebooks/ink/recognition.ts).
  const sizes = useRef(new Map<string, PageSize>());
  const recognised = useRef(new Map<string, unknown>());
  async function recognizeSaved(snapshot: InkDoc, version: number) {
    if (!recognitionAvailable()) return;
    const texts: Record<string, string> = {};
    for (const [page, items] of Object.entries(snapshot.pages)) {
      const size = sizes.current.get(page);
      if (!size || recognised.current.get(page) === items) continue;
      const request = recognitionRequest(recognitionId("search"), size, items);
      if (!request) continue;
      const result = await recognizeInk(request);
      if (!result) continue;
      recognised.current.set(page, items);
      texts[page] = result.text;
    }
    if (!Object.keys(texts).length) return;
    try {
      await api(inkUrl, { version, recognized: texts });
    } catch {}
  }
  // Saves the ink as a new version; true when saved.
  const busy = useRef(false);
  // The server will never take them (another version of the file, a page
  // locked meanwhile): the way out is to give them up.
  const refused = useRef(false);
  async function save(): Promise<boolean> {
    const current = inkRef.current;
    if (!current || busy.current) return false;
    const snapshot = editor.docRef.current;
    busy.current = true;
    setSaving(true);
    const work = async () => {
      try {
        const result = await api<{ version: number; conflict: { by: string | null; at: number; version: number } | null }>(inkUrl, {
          base: current.version,
          doc: snapshot,
          // The version of the file it was written on (#1659).
          fileVersion: current.fileVersion,
        });
        refused.current = false;
        inkRef.current = { ...current, version: result.version };
        setInk((now) => (now ? { ...now, version: result.version } : now));
        editor.markSaved(snapshot);
        // PDFs on whiteboards show the new ink (#455, modules/whiteboards/ui/pdf-board-page.tsx).
        window.dispatchEvent(new CustomEvent(PDF_INK_EVENT, { detail: { src } }));
        recognizeSaved(snapshot, result.version).catch(() => console.warn("PDF handwriting recognition failed"));
        setVersions(null);
        if (result.conflict) {
          const by = result.conflict.by || t("Jemand", "Someone");
          setNotice({
            text: t(
              `${by} hat die Anmerkungen inzwischen ebenfalls geändert. Deine Fassung ist gespeichert; die andere findest du unter „Versionen“.`,
              `${by} changed the annotations in the meantime as well. Your version is saved; the other one is under “Versions”.`,
            ),
          });
        } else setNotice(null);
        return true;
      } catch (e) {
        refused.current = e instanceof ApiError && e.status === 409;
        setNotice({ text: errorMessage(e) || t("Die Anmerkungen konnten nicht gespeichert werden. Versuche es noch einmal.", "The annotations could not be saved. Try again."), error: true });
        return false;
      }
    };
    return await work().finally(() => {
      busy.current = false;
      setSaving(false);
    });
  }
  // Before leaving them: saved, or given up when they cannot be. False: stay.
  async function saveOrDiscard(): Promise<boolean> {
    if (!editor.dirty || (await save())) return true;
    if (!refused.current) return false;
    const question = t("Deine Anmerkungen verwerfen? Mit „Mit Anmerkungen herunterladen“ kannst du sie vorher sichern.", "Discard your annotations? You can keep them first with “Download with annotations”.");
    if (!(await confirmDanger(question, t("Verwerfen", "Discard")))) return false;
    refused.current = false;
    setNotice(null);
    reset(emptyInk());
    // The file as it is now, also where nobody told of the new version.
    const fileId = fileIdOf(src);
    if (fileId) fileContentChanged(fileId);
    return true;
  }
  async function convert(size: PageSize) {
    const result = await convertSelection(editor, size);
    if (result === "empty") setNotice({ text: t("In der Auswahl wurde kein Text erkannt.", "No text was recognised in the selection.") });
    if (result === "failed") setNotice({ text: t("Die Handschrift konnte nicht erkannt werden.", "The handwriting could not be recognised."), error: true });
  }
  async function showVersions() {
    if (versions) return setVersions(null);
    try {
      const data = await api<{ versions: InkVersion[] }>(`${inkUrl}?versions=1`);
      setVersions(data.versions);
    } catch (e) {
      setNotice({ text: errorMessage(e) ?? "", error: true });
    }
  }
  async function loadVersion(version: number) {
    setVersions(null);
    try {
      const data = await api<{ doc: InkDoc }>(`${inkUrl}?version=${version}`);
      editor.commit(parseInk(data.doc));
      setNotice({ text: t(`Version ${version} geladen. Speichern stellt sie wieder her.`, `Version ${version} loaded. Saving restores it.`) });
    } catch (e) {
      setNotice({ text: errorMessage(e) ?? "", error: true });
    }
  }
  // The PDF with the ink drawn into it (vectors, original pages): the one
  // shown, which the address may no longer give.
  async function downloadAnnotated(shown: PdfDocument) {
    setExporting(true);
    const flow = async () => {
      const { flattenInk } = await loadPdfExport();
      const bytes = await flattenInk(await shown.getData(), editor.docRef.current);
      const base = (title || "document.pdf").replace(/\.pdf$/i, "");
      downloadBlob(`${base} (${t("mit Anmerkungen", "annotated")}).pdf`, new Blob([bytes.slice()], { type: "application/pdf" }));
    };
    try {
      await flow();
    } catch (e) {
      setNotice({
        text:
          errorMessage(e) === "encrypted"
            ? t("Dieses PDF ist geschützt; es lässt sich nur ohne Anmerkungen herunterladen.", "This PDF is protected; it can only be downloaded without annotations.")
            : t("Das PDF mit Anmerkungen konnte nicht erstellt werden.", "The PDF with annotations could not be created."),
        error: true,
      });
    }
    setExporting(false);
  }
  const onSize = (page: string, size: PageSize) => { sizes.current.set(page, size); };
  const pageInk: PageInk = {
    editor,
    editing: annotating,
    show: !!ink,
    onSize,
    convert: annotating && canRecognize ? (size) => { convert(size).catch(() => console.warn("PDF handwriting conversion failed")); } : undefined,
  };
  // Unsaved ink is not lost by closing the tab unnoticed.
  const dirty = annotating && editor.dirty;
  useEventListener(dirty ? globalThis.window : null, "beforeunload", (event) => event.preventDefault());
  return {
    // Changes with the version of the PDF shown: its document is read again.
    content,
    editor,
    ink,
    saving,
    exporting,
    notice,
    setNotice,
    versions,
    showVersions,
    loadVersion,
    save,
    saveOrDiscard,
    downloadAnnotated,
    annotated: hasInk(editor.doc),
    pageInk,
  };
}
export type PdfAnnotations = ReturnType<typeof usePdfAnnotations>;

// The annotating bar: the ink tools, the save state, versions, save and –
// in the viewer – "Fertig".
export function AnnotateBar({ ann, onDone }: { ann: PdfAnnotations; onDone?: () => void }) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const placeMenu = useMenuPlacement();
  const { editor, versions } = ann;
  return (
    <InkToolbar editor={editor}>
      <span className="ink-status text-sm whitespace-nowrap" role="status">
        {ann.saving ? t("Wird gespeichert …", "Saving …") : editor.dirty ? t("Nicht gespeichert", "Not saved") : t("Gespeichert", "Saved")}
      </span>
      <div className="ink-menu-anchor relative">
        <button type="button" aria-label={t("Versionen", "Versions")} title={t("Versionen", "Versions")} aria-expanded={!!versions} onClick={() => { ann.showVersions().catch(() => console.warn("PDF annotation action failed")); }}>
          <ClockCounterClockwise size={19} />
        </button>
        {versions && (
          <div ref={placeMenu} className="ink-menu ink-versions max-h-half-screen overflow-y-auto" role="menu" aria-label={t("Versionen", "Versions")}>
            {!versions.length && <span className="ink-menu-hint -mt-fixed-4 mr-0 mb-fixed-4 ml-fixed-26">{t("Noch keine gespeicherte Version.", "No saved version yet.")}</span>}
            {versions.map((v) => (
              <button key={v.version} type="button" role="menuitem" onClick={() => { ann.loadVersion(v.version).catch(() => console.warn("PDF annotation action failed")); }}>
                <strong>{t(`Version ${v.version}`, `Version ${v.version}`)}</strong>
                <span>{[v.by, formatDateTime(new Date(v.at), undefined), t(`${v.items} Elemente`, `${v.items} items`)].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <button type="button" aria-label={t("Speichern", "Save")} title={t("Speichern", "Save") + keyHints.suffix("Mod+S")} disabled={ann.saving || !editor.dirty} onClick={() => { ann.save().catch(() => console.warn("PDF annotation action failed")); }}>
        <FloppyDisk size={19} />
      </button>
      {onDone && (
        <button type="button" className="ink-done" onClick={onDone} disabled={ann.saving}>
          <Check size={17} />
          <span>{t("Fertig", "Done")}</span>
        </button>
      )}
    </InkToolbar>
  );
}

export function PdfNotice({ notice, onDismiss }: { notice: PdfNoticeText | null; onDismiss: () => void }) {
  const t = useT();
  if (!notice) return null;
  return (
    <p
      className={cn(
        "pdf-viewer-notice m-0 flex items-center gap-2 px-4 py-2 text-md [.pdf-panel_&]:mx-3 [.pdf-panel_&]:mt-2 [.pdf-panel_&]:flex-none",
        notice.error ? "bg-pdf-notice-error text-pdf-notice-error-text" : "bg-pdf-notice text-pdf-notice-text",
      )}
      role={notice.error ? "alert" : "status"}
    >
      {notice.text}
      <button type="button" className="ml-auto p-1 text-inherit" aria-label={t("Hinweis schließen", "Dismiss")} onClick={onDismiss}>
        <X size={14} />
      </button>
    </p>
  );
}

// A page of the viewer (ViewerPage's class) as the pages area finds it:
// for the page in view, jumps, and two-finger zoom (usePinchZoom's
// sheetSelector).
export const PAGE_SELECTOR = ".pdf-page-wrap";
const pageElement = (scroller: HTMLElement | null, number: number) =>
  scroller?.querySelector<HTMLElement>(`${PAGE_SELECTOR}[data-page="${number}"]`) ?? null;
// Where a page's top lands when jumped to: a little below the area's top.
const PAGE_MARGIN = 12;

// The page of `scroller` a third down from its top.
export function currentPageOf(scroller: HTMLElement | null) {
  if (!scroller) return 1;
  const pages = [...scroller.querySelectorAll<HTMLElement>(PAGE_SELECTOR)];
  const middle = scroller.scrollTop + scroller.clientHeight / 3;
  const page = pages.findLast((p) => p.offsetTop <= middle);
  return Number(page?.dataset.page || 1);
}
// Scrolls `scroller` to the top of page `number` once it is laid out.
export function scrollToPage(scroller: HTMLElement | null, number: number, behavior: ScrollBehavior = "auto") {
  const page = pageElement(scroller, number);
  if (!scroller || !page) return false;
  scroller.scrollTo({ top: Math.max(0, page.offsetTop - PAGE_MARGIN), behavior });
  return true;
}
// Scrolls to a place a link names: the page, and the height on it (in
// points, as a share of the page's height); the page's top when its
// height cannot be read.
export async function scrollToPlace(scroller: HTMLElement | null, doc: PdfDocument, place: PdfPlace) {
  let share = 0;
  if (place.y)
    try {
      const { height } = (await doc.getPage(place.page)).getViewport({ scale: 1 });
      share = height > 0 ? Math.min(1, place.y / height) : 0;
    } catch {}
  const page = pageElement(scroller, place.page);
  if (!scroller || !page) return false;
  const offset = share ? share * page.clientHeight - 40 : 0;
  scroller.scrollTo({ top: Math.max(0, page.offsetTop - PAGE_MARGIN + Math.max(0, offset)), behavior: "auto" });
  return true;
}
