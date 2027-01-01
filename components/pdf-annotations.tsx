"use client";
// What the PDF viewer (pdf-viewer-dialog.tsx) and the PDF side panel
// (pdf-panel.tsx, #392) share: the pages drawn near the visible area, and
// the annotations ("Anmerken") – the ink of the PDF (lib/ink-store.ts,
// `<file>/ink`), loaded with the PDF, saved as versions, editable for who
// may edit the page the file belongs to (not in encrypted spaces or on
// locked pages: the server says `canEdit`). Both show the same annotations;
// there is no second store.
import { jumpedTo } from "@/lib/pdf-current-page";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { formatDateTime } from "@/lib/clock";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ClockCounterClockwise, FileArrowDown, FloppyDisk, X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import type { ContextMenuAction } from "./context-menu";
import { api, ApiError, downloadBlob } from "./ui";
import { InkLayer } from "./ink/ink-layer";
import { InkToolbar } from "./ink/ink-toolbar";
import { InkMenu } from "./ink/ink-menu";
import { useInkEditor, type InkEditor } from "./ink/use-ink-editor";
import { convertSelection } from "./ink/convert";
import { fileSubAddress } from "@/lib/file-address";
import { fileIdOf } from "@/lib/file-cells";
import { confirmDanger } from "./confirm-dialog";
import { fileContentChanged, useFileContent } from "./file-content";
import { PDF_INK_EVENT, type PdfDocument } from "./pdf-viewer";
import { borrowPdf, holdParts, pdfData, restMeanwhile, retryParts, usePdfProgress, usePdfTrouble } from "./pdf-document";
import { useNear, usePageCanvas } from "./pdf-canvas";
import { PdfPageText } from "./pdf-page-text";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { keepEndInFirstRow } from "@/lib/ink/bar-rows";
import type { PageSize } from "@/lib/ink/coords";
import type { PieceTrouble } from "@/lib/pdf-pieces";
import { emptyInk, hasInk, parseInk, type InkDoc } from "@/lib/ink/model";
import { moduleShown } from "@/lib/feature-modules-client";
import { recognitionAvailable, recognitionId, recognitionRequest, recognizeInk } from "@/lib/ink/recognition";

export { useFirstPageSize } from "./pdf-page-size";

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

const aspectOf = (size: PageSize | null | undefined) => (size ? `${size.width} / ${size.height}` : undefined);

// One page; drawn while it is near the visible area (pdf-canvas.ts). The ink
// lies over it in page units (PDF points), whatever the zoom. `overlay` lies
// above the ink (the panel's region lasso).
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
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNear(canvas, "800px 0px", number <= 2);
  const slow = usePageCanvas(canvas, { source: doc, page: number, width, near, atOnce: number <= 2 });
  // The text and the ink stay once the page was near; only its pixels go.
  const [visible, setVisible] = useState(near);
  if (near && !visible) setVisible(true);
  const [size, setSize] = useState<PageSize | null>(null);
  // The page size (for the ink) once the page comes near: large PDFs do
  // not load every page up front.
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    doc
      .getPage(number)
      .then((page) => {
        const { width: w, height: h } = page.getViewport({ scale: 1 });
        if (alive) {
          setSize({ width: w, height: h });
          ink.onSize(String(number), { width: w, height: h });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, number, visible]);
  return (
    <div className="pdf-page-wrap" data-page={number} role="group" aria-label={t(`Seite ${number} von ${doc.numPages}`, `Page ${number} of ${doc.numPages}`)} style={{ width }}>
      {visible && <PdfPageText source={doc} page={number} sayEmpty />}
      <canvas ref={canvas} aria-hidden="true" className="pdf-page" data-page={number} style={{ width, aspectRatio: aspectOf(size ?? placeholder) }} />
      {slow && (
        <span className="pdf-page-wait" aria-hidden="true">
          {t("Wird geladen …", "Loading …")}
        </span>
      )}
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
  // on this one (a save on the earlier one is refused, lib/ink-store.ts); what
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
  useEffect(() => {
    let alive = true;
    // Decrypted on this device (#1662): the server has no annotations of it.
    if (src.startsWith("blob:")) {
      setInk({ version: 0, canEdit: false });
      return;
    }
    api<{ doc: InkDoc; version: number; canEdit: boolean; fileVersion?: number }>(inkUrl)
      .then((data) => {
        if (!alive) return;
        // Hidden for this person (#836): no "Anmerken" for a PDF without
        // annotations; ones that exist stay editable.
        const doc = parseInk(data.doc);
        reset(doc);
        setInk({ version: data.version, canEdit: data.canEdit && (moduleShown("pdf") || hasInk(doc)), fileVersion: data.fileVersion });
      })
      // Without ink (older server, no access to it) the PDF still shows.
      .catch(() => alive && setInk({ version: 0, canEdit: false }));
    return () => {
      alive = false;
    };
  }, [src, inkUrl, reset, content]);
  const inkRef = useRef(ink);
  inkRef.current = ink;
  // Said as soon as it is known, not only with the next save.
  const unsaved = editor.dirty;
  useEffect(() => {
    if (outdated && unsaved) setNotice({ text: t("Die Datei hat inzwischen eine neue Version. Deine Anmerkungen gehören zur vorigen – öffne die Datei neu.", "The file has a new version by now. Your annotations belong to the previous one – open the file again."), error: true });
  }, [outdated, unsaved, t]);

  // In the app: the handwriting of changed pages recognised on the device,
  // its text saved with the ink for search (lib/ink/recognition.ts).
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
      // PDFs on whiteboards show the new ink (#455, components/whiteboard/pdf-board-page.tsx).
      window.dispatchEvent(new CustomEvent(PDF_INK_EVENT, { detail: { src } }));
      void recognizeSaved(snapshot, result.version);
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
      setNotice({ text: (e as Error).message || t("Die Anmerkungen konnten nicht gespeichert werden. Versuche es noch einmal.", "The annotations could not be saved. Try again."), error: true });
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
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
  const [canRecognize, setCanRecognize] = useState(false);
  useEffect(() => setCanRecognize(recognitionAvailable()), []);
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
      setNotice({ text: (e as Error).message, error: true });
    }
  }
  async function loadVersion(version: number) {
    setVersions(null);
    try {
      const data = await api<{ doc: InkDoc }>(`${inkUrl}?version=${version}`);
      editor.commit(parseInk(data.doc));
      setNotice({ text: t(`Version ${version} geladen. Speichern stellt sie wieder her.`, `Version ${version} loaded. Saving restores it.`) });
    } catch (e) {
      setNotice({ text: (e as Error).message, error: true });
    }
  }
  // The PDF with the ink drawn into it (vectors, original pages): the one
  // shown, which the address may no longer give.
  async function downloadAnnotated(shown: PdfDocument) {
    setExporting(true);
    try {
      const { flattenInk } = await import("@/lib/ink/pdf-export");
      const bytes = await flattenInk(await pdfData(shown), editor.docRef.current);
      const base = (title || "document.pdf").replace(/\.pdf$/i, "");
      downloadBlob(`${base} (${t("mit Anmerkungen", "annotated")}).pdf`, new Blob([bytes as BlobPart], { type: "application/pdf" }));
    } catch (e) {
      setNotice({
        text:
          (e as Error).message === "encrypted"
            ? t("Dieses PDF ist geschützt; es lässt sich nur ohne Anmerkungen herunterladen.", "This PDF is protected; it can only be downloaded without annotations.")
            : t("Das PDF mit Anmerkungen konnte nicht erstellt werden.", "The PDF with annotations could not be created."),
        error: true,
      });
    } finally {
      setExporting(false);
    }
  }
  const onSize = useCallback((page: string, size: PageSize) => void sizes.current.set(page, size), []);
  const pageInk: PageInk = {
    editor,
    editing: annotating,
    show: !!ink,
    onSize,
    convert: annotating && canRecognize ? (size) => void convert(size) : undefined,
  };
  // Unsaved ink is not lost by closing the tab unnoticed.
  const dirty = annotating && editor.dirty;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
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
    closeVersions: () => setVersions(null),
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
// in the viewer – "Fertig". In more than one row those stand in the first
// (lib/ink/bar-rows.ts).
export function AnnotateBar({ ann, onDone }: { ann: PdfAnnotations; onDone?: () => void }) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const { editor, versions } = ann;
  const status = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const bar = status.current?.closest<HTMLElement>(".ink-toolbar");
    if (bar) return keepEndInFirstRow(bar);
  }, []);
  const saving = t("Wird gespeichert …", "Saving …"),
    unsaved = t("Nicht gespeichert", "Not saved"),
    saved = t("Gespeichert", "Saved");
  return (
    <InkToolbar editor={editor}>
      {/* As wide as its widest text: no stroke moves the tools beside it. */}
      <span ref={status} className="ink-status" role="status" data-texts={[saving, unsaved, saved].join("\n")}>
        {ann.saving ? saving : editor.dirty ? unsaved : saved}
      </span>
      <div className="ink-menu-anchor">
        <button type="button" aria-label={t("Versionen", "Versions")} title={t("Versionen", "Versions")} aria-haspopup="menu" aria-expanded={!!versions} onClick={() => void ann.showVersions()}>
          <ClockCounterClockwise size={19} />
        </button>
        {versions && (
          <InkMenu label={t("Versionen", "Versions")} className="ink-versions" close={ann.closeVersions}>
            {!versions.length && <span className="ink-menu-hint">{t("Noch keine gespeicherte Version.", "No saved version yet.")}</span>}
            {versions.map((v) => (
              <button key={v.version} type="button" role="menuitem" onClick={() => void ann.loadVersion(v.version)}>
                <strong>{t(`Version ${v.version}`, `Version ${v.version}`)}</strong>
                <span>{[v.by, formatDateTime(new Date(v.at), LOCALE_TAG), t(`${v.items} Elemente`, `${v.items} items`)].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </InkMenu>
        )}
      </div>
      <button type="button" aria-label={t("Speichern", "Save")} title={t("Speichern", "Save") + keyHints.suffix("Mod+S")} disabled={ann.saving || !editor.dirty} onClick={() => void ann.save()}>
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

// "Mit Anmerkungen herunterladen" beside the plain download, once there are
// annotations: in the viewer's bar and in the side panel's (#1993); on phones
// an entry of their "…" (components/pdf-more-menu.tsx).
export function useAnnotatedDownload(ann: PdfAnnotations, doc: PdfDocument | null, size = 18): ContextMenuAction | null {
  const t = useT();
  // Written on: the file whole, so that it can be had with the annotations
  // also when another version took its place meanwhile.
  const written = ann.editor.dirty;
  useEffect(() => {
    if (!doc || !written) return;
    const { done, release } = holdParts(doc);
    done.catch(() => {});
    return release;
  }, [doc, written]);
  if (!ann.annotated || !doc) return null;
  return { icon: <FileArrowDown size={size} />, label: t("Mit Anmerkungen herunterladen", "Download with annotations"), disabled: ann.exporting, run: () => void ann.downloadAnnotated(doc) };
}
export function AnnotatedDownload({ action }: { action: ContextMenuAction | null }) {
  if (!action) return null;
  return (
    <button type="button" className="icon-button" aria-label={action.label} title={action.label} disabled={action.disabled} onClick={action.run}>
      {action.icon}
    </button>
  );
}

export function PdfNotice({ notice, onDismiss }: { notice: PdfNoticeText | null; onDismiss: () => void }) {
  const t = useT();
  if (!notice) return null;
  return (
    <p className={`pdf-viewer-notice${notice.error ? " is-error" : ""}`} role={notice.error ? "alert" : "status"}>
      {notice.text}
      <button type="button" aria-label={t("Hinweis schließen", "Dismiss")} onClick={onDismiss}>
        <X size={14} />
      </button>
    </p>
  );
}

// The document an open viewer shows: the file at `src`, opened again for
// another version (`content`) and on request (`again`), and what is missing.
// A large file shows its pages before all of it is there (lib/pdf-pieces.ts);
// the rest comes meanwhile, so that turning its pages does not wait.
export function useViewerPdf(src: string, content: string) {
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [error, setError] = useState(false);
  const [tries, setTries] = useState(0);
  const progress = usePdfProgress(src);
  useEffect(() => {
    let alive = true;
    const held = borrowPdf(src);
    held.doc.then((d) => alive && setDoc(d)).catch(() => alive && setError(true));
    return () => {
      alive = false;
      held.release();
    };
  }, [src, content, tries]);
  useEffect(() => (doc ? restMeanwhile(doc) : undefined), [doc]);
  const trouble = usePdfTrouble(doc);
  const again = useCallback(() => {
    setError(false);
    if (!doc || !retryParts(doc)) setTries((n) => n + 1);
  }, [doc]);
  return { doc, error, progress, trouble, again };
}
export function PdfError({ again }: { again: () => void }) {
  const t = useT();
  return (
    <div className="pdf-viewer-message pdf-viewer-error" role="alert">
      <p>{t("Das PDF ließ sich nicht anzeigen. Du kannst es herunterladen.", "The PDF could not be shown. You can download it.")}</p>
      <button type="button" className="button compact" onClick={again}>
        {t("Erneut versuchen", "Try again")}
      </button>
    </div>
  );
}
// Parts of the file that are missing: the pages that are there stay.
export function PdfTrouble({ src, trouble, again }: { src: string; trouble: PieceTrouble | null; again: () => void }) {
  const t = useT();
  // Another version of a file opens by itself (or usePdfAnnotations says why
  // not); elsewhere nobody told of it.
  if (!trouble || (trouble === "changed" && fileIdOf(src))) return null;
  return (
    <p className="pdf-viewer-notice is-error" role="alert">
      {trouble === "changed" ? t("Die Datei hat inzwischen eine neue Version.", "The file has a new version by now.") : t("Ein Teil des PDFs ließ sich nicht laden.", "Part of the PDF could not be loaded.")}
      <button type="button" className="pdf-viewer-again" onClick={again}>
        {trouble === "changed" ? t("Neu laden", "Reload") : t("Erneut versuchen", "Try again")}
      </button>
    </p>
  );
}

// Scrolls `scroller` to the top of page `number` once it is laid out.
export function scrollToPage(scroller: HTMLElement | null, number: number) {
  const page = scroller?.querySelector<HTMLElement>(`.pdf-page-wrap[data-page="${number}"]`);
  if (!scroller || !page) return false;
  scroller.scrollTo({ top: Math.max(0, page.offsetTop - 12), behavior: "auto" });
  jumpedTo(scroller, number);
  return true;
}
