"use client";
// Own paper templates of notebooks (modules/notebooks/notebook-library.ts): how one lies
// under the ink of a sheet, and the "Own" section of the paper dialog –
// the workspace's templates, "Add template …" from a picture or a page of
// a PDF (a planner page, a form), renaming and deleting. Choosing one sets
// `paper.image = { template, fit }`; the server copies it onto the page.
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Check, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { api, Modal } from "@/modules/ui/ui/ui";
import { PdfBackground } from "./paper";
import { useFileSrc } from "./ink/ink-picture";
import { loadPdf } from "@/modules/ui/ui/pdf-loader";
import type { Paper, PaperFit, PaperImage } from "@/modules/shared/notebook-paper";
import { createTemplate, listTemplates, preparePicture, type TemplateEntry } from "./notebook-media";


// The own template of a sheet over its paper colour, under the ink.
// `src`: another address of the picture (a template not yet on the page,
// in the paper dialog's preview).
export function PaperImageLayer({ image, size, width, eager = false, src }: { image: PaperImage; size: { width: number; height: number }; width: number; eager?: boolean; src?: string }) {
  const shared = useFileSrc();
  const url = src || (image.file ? shared(image.file) : null);
  if (!url) return null;
  if (image.kind === "pdf") return <PdfBackground src={url} page={1} width={width} eager={eager} />;
  const tile = image.fit === "tile" && image.width && image.height;
  return (
    <span
      className="notebook-paper-image absolute inset-[0] pointer-events-none"
      aria-hidden="true"
      style={{
        backgroundImage: `url("${url}")`,
        backgroundSize: tile ? `${(Math.max(image.width!, size.width / 20) / size.width) * 100}% ${(Math.max(image.height!, size.height / 20) / size.height) * 100}%` : "100% 100%",
        backgroundRepeat: tile ? "repeat" : "no-repeat",
      }}
    />
  );
}

function TemplatePreview({ template }: { template: TemplateEntry }) {
  if (template.kind === "pdf") return <PdfBackground src={template.url} page={1} width={96} />;
  return <img src={template.url} alt="" loading="lazy" />;
}

export function useNotebookLibrary<T extends { id: string; name: string }>(
  pageId: string, visible: boolean, list: (id: string) => Promise<T[]>, onError: (message: string) => void,
) {
  const t = useT();
  const [entries, setEntries] = useState<T[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const loading = useRef<AbortSignal | null>(null);
  const pending = useRef(false);
  const reportRef = useLiveRef(onError);
  const load = useCallback(async (signal: AbortSignal) => {
    if (!visible) return;
    loading.current = signal;
    signal.addEventListener("abort", () => {
      if (loading.current === signal) loading.current = null;
    }, { once: true });
    const work = async () => {
      try {
        const items = await list(pageId);
        if (loading.current === signal) setEntries(items);
      } catch (cause) {
        if (loading.current === signal) throw cause;
      }
    };
    await work().finally(() => {
      if (loading.current === signal) loading.current = null;
    });
  }, [list, pageId, visible]);
  useAbortableTask(load, {
    reload: revision,
    onError: () => reportRef.current?.(t("Anfrage fehlgeschlagen", "Request failed")),
  });

  function refresh() {
    loading.current = null;
    setRevision((value) => value + 1);
  }
  function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    action().catch(() => {
      reportRef.current?.(t("Anfrage fehlgeschlagen", "Request failed"));
    }).finally(() => {
      pending.current = false;
      if (reportRef.current) setBusy(false);
    });
  }
  function rename<Result>(update: (id: string, name: string) => Promise<Result>) {
    if (!renaming || pending.current) return;
    const { id } = renaming;
    const name = renaming.name.trim();
    if (!name || name === entries?.find((entry) => entry.id === id)?.name) {
      setRenaming(null);
      return;
    }
    run(async () => {
      await update(id, name);
      if (loading.current) refresh();
      setEntries((items) => items?.map((entry) => entry.id === id ? { ...entry, name } : entry) ?? null);
      setRenaming(null);
    });
  }
  function removeEntry(id: string) {
    if (loading.current) refresh();
    setEntries((items) => items?.filter((entry) => entry.id !== id) ?? null);
    setRenaming((draft) => draft?.id === id ? null : draft);
  }
  return { entries, setEntries, busy, run, rename, renaming, setRenaming, removeEntry, isMounted: () => reportRef.current !== null,
    refresh };
}

export function CustomPaperSection(props: Parameters<typeof CustomPaperSectionBody>[0]) {
  return <CustomPaperSectionBody key={props.pageId} {...props} />;
}

function CustomPaperSectionBody({
  pageId,
  draft,
  onChoose,
  onError,
}: {
  pageId: string;
  draft: Paper;
  // The template's entry too when one of the list is chosen (its picture).
  onChoose: (image: PaperImage | null, entry?: TemplateEntry) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const choiceRef = useLiveRef({ chosen: draft.image?.template, onChoose });
  const { entries: templates, setEntries: setTemplates, busy, run, rename, renaming, setRenaming, removeEntry, isMounted, refresh } =
    useNotebookLibrary(pageId, true, listTemplates, onError);
  const chosen = draft.image?.template || null;
  const submitName = () => rename((id, name) => api("/api/command", { action: "notebook.template.update", templateId: id, name }));
  const remove = async (template: TemplateEntry) => {
    if (!(await confirmDanger(t(`„${template.name}“ löschen? Blätter mit dieser Vorlage behalten sie.`, `Delete “${template.name}”? Sheets with this template keep it.`), t("Löschen", "Delete")))) return;
    if (!isMounted()) return;
    await api("/api/command", { action: "notebook.template.delete", templateId: template.id });
    removeEntry(template.id);
    if (choiceRef.current?.chosen === template.id) choiceRef.current.onChoose(null);
  };
  return (
    <fieldset className="paper-dialog-section display-grid gap-fixed-8 min-w-[0] m-[0] p-[0] [border:0] notebook-own-paper">
      <legend>{t("Eigene", "Own||paper templates")}</legend>
      <div className="paper-dialog-templates gap-fixed-8">
        {templates?.map((template) => (
          <label key={template.id} className={`notebook-own-template${chosen === template.id ? " chosen" : ""}`}>
            <input type="radio" name="notebook-template" checked={chosen === template.id} onChange={() => onChoose({ template: template.id, fit: template.fit }, template)} />
            <span className={`paper-dialog-tile relative block w-full max-w-fixed-46 aspect-595/842 overflow-hidden rounded-[theme(--spacing-fixed-2)]${draft.color === "dark" ? " is-dark" : ""}`} style={{ aspectRatio: `${template.width} / ${template.height}` }}>
              <TemplatePreview template={template} />
            </span>
            {renaming?.id === template.id ? (
              <input
                autoFocus
                className="input"
                aria-label={t("Name der Vorlage", "Template name")}
                readOnly={busy} value={renaming.name}
                maxLength={120}
                onClick={(e) => e.preventDefault()}
                onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitName();
                  }
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    if (!busy) setRenaming(null);
                  }
                }}
                onBlur={submitName}
              />
            ) : (
              <span className="paper-dialog-tile-name">{template.name}</span>
            )}
            <span className="paper-dialog-check absolute top-fixed-5 right-fixed-5 place-items-center w-fixed-18 h-fixed-18 rounded-[50%] [background:var(--blue)] text-primary-foreground" aria-hidden="true">
              <Check size={11} weight="bold" />
            </span>
            {template.canEdit && (
              <span className="notebook-own-actions flex gap-(--action-gap)">
                <button type="button" className="icon-button" disabled={busy} aria-label={t(`${template.name} umbenennen`, `Rename ${template.name}`)} onClick={(e) => (e.preventDefault(), setRenaming({ id: template.id, name: template.name }))}>
                  <PencilSimple size={13} />
                </button>
                <button type="button" className="icon-button" disabled={busy} aria-label={t(`${template.name} löschen`, `Delete ${template.name}`)} onClick={(e) => (e.preventDefault(), run(() => remove(template)))}>
                  <Trash size={13} />
                </button>
              </span>
            )}
          </label>
        ))}
        <button type="button" className="notebook-own-add" onClick={() => setAdding(true)}>
          <Plus size={18} />
          <span>{t("Vorlage hinzufügen …", "Add template …")}</span>
        </button>
      </div>
      {draft.image?.template && templates?.find((tpl) => tpl.id === draft.image?.template)?.kind === "image" && (
        <div className="segmented notebook-own-fit" role="radiogroup" aria-label={t("Anordnung", "Layout||paper template")}>
          {Array.of<PaperFit>("stretch", "tile").map((fit) => (
            <label key={fit} data-active={(draft.image?.fit || "stretch") === fit}>
              <input type="radio" name="notebook-own-fit" checked={(draft.image?.fit || "stretch") === fit} onChange={() => onChoose({ ...draft.image!, fit }, templates?.find((tpl) => tpl.id === draft.image?.template))} />
              {fit === "stretch" ? t("Auf das Blatt strecken", "Stretch to the sheet") : t("Kacheln", "Tile")}
            </label>
          ))}
        </div>
      )}
      {adding && <AddTemplateDialog
        pageId={pageId}
        onClose={() => setAdding(false)}
        onError={onError}
        onAdded={(template) => {
          setAdding(false);
          setTemplates((list) => [...(list || []), template]);
          refresh();
          onChoose({ template: template.id, fit: template.fit }, template);
        }}
      />}
    </fieldset>
  );
}

// A picture or a PDF page as a new template of the workspace.
function AddTemplateDialog({ pageId, onClose, onAdded, onError }: { pageId: string; onClose: () => void; onAdded: (template: TemplateEntry) => void; onError: (message: string) => void }) {
  const t = useT();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [name, setName] = useState("");
  const [fit, setFit] = useState<PaperFit>("stretch");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pdf = !!file && (file.type === "application/pdf" || /\.pdf$/i.test(file.name));
  const activeRef = useLiveRef({ onAdded, onError });
  const cancelled = useRef(false);
  const saving = useRef(false);
  function cancel() {
    cancelled.current = true;
    onClose();
  }
  const loadPreview = useCallback(async (signal: AbortSignal) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
    setPreview(url);
    if (pdf) return (await loadPdf(url)).numPages;
  }, [file, pdf]);
  useAbortableTask(loadPreview, {
    onSuccess: (count) => { if (count !== undefined) setPages(count); },
    onError: () => setPages(0),
  });
  const save = async () => {
    if (!file || saving.current || !activeRef.current || cancelled.current) return;
    saving.current = true;
    setBusy(true);
    const work = async () => {
      try {
        // Pictures as shown (camera orientation applied, no EXIF data).
        const upload = pdf ? file : (await preparePicture(file)).file;
        if (!activeRef.current || cancelled.current) return;
        const template = await createTemplate(pageId, upload, { name: name.trim() || file.name.replace(/\.[^.]+$/, ""), fit: pdf ? "stretch" : fit, pdfPage: pdf ? page : undefined });
        if (activeRef.current && !cancelled.current) activeRef.current.onAdded(template);
      } catch {
        if (activeRef.current && !cancelled.current) activeRef.current.onError(t("Anfrage fehlgeschlagen", "Request failed"));
      }
    };
    await work().finally(() => {
      saving.current = false;
      if (activeRef.current && !cancelled.current) setBusy(false);
    });
  };
  return (
    <Modal sheet open onClose={cancel} title={t("Papiervorlage hinzufügen", "Add paper template")} className="notebook-template-dialog">
      <div className="notebook-paper-form display-grid gap-fixed-14">
        <p>
          {t(
            "Ein Bild oder eine PDF-Seite (z. B. eine Planerseite) wird Papier für Blätter. Alle im Arbeitsbereich können die Vorlage nutzen; wer sie erstellt, kann sie umbenennen und löschen.",
            "A picture or a PDF page (a planner page, say) becomes paper for sheets. Everyone in the workspace can use the template; whoever adds it can rename and delete it.",
          )}
        </p>
        <button type="button" className="button" disabled={busy} onClick={() => input.current?.click()}>
          {file ? file.name : t("Bild oder PDF wählen …", "Choose picture or PDF …")}
        </button>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
          hidden
          onChange={(e) => {
            const chosen = e.target.files?.[0] || null;
            e.target.value = "";
            setPages(0);
            setPreview(null);
            setFile(chosen);
            setPage(1);
            if (chosen && !name) setName(chosen.name.replace(/\.[^.]+$/, "").slice(0, 120));
          }}
        />
        {preview && (
          <div className="notebook-template-chosen relative w-fixed-160 max-h-fixed-240 overflow-hidden rounded-[theme(--spacing-fixed-6)] [box-shadow:theme(--notebook-template-shadow)]">
            {pdf ? <PdfBackground src={preview} page={page} width={160} eager /> : <img src={preview} alt="" />}
          </div>
        )}
        {pdf && pages > 1 && (
          <label>
            {t("Seite", "Page")}
            <input disabled={busy} className="input" type="number" min={1} max={pages} value={page} onChange={(e) => setPage(Math.max(1, Math.min(pages, Number(e.target.value) || 1)))} />
            <span className="notebook-insert-hint text-secondary-text [font-size:var(--text-md)]">{t(`von ${pages}`, `of ${pages}`)}</span>
          </label>
        )}
        <label>
          {t("Name", "Name")}
          <input disabled={busy} className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        {file && !pdf && (
          <fieldset disabled={busy}>
            <legend>{t("Anordnung", "Layout||paper template")}</legend>
            <label>
              <input type="radio" name="notebook-new-fit" checked={fit === "stretch"} onChange={() => setFit("stretch")} />
              {t("Auf das Blatt strecken", "Stretch to the sheet")}
            </label>
            <label>
              <input type="radio" name="notebook-new-fit" checked={fit === "tile"} onChange={() => setFit("tile")} />
              {t("Kacheln (Muster)", "Tile (pattern)")}
            </label>
          </fieldset>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={cancel}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={!file || busy} onClick={save}>
            {busy ? t("Wird hochgeladen …", "Uploading …") : t("Hinzufügen", "Add")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
