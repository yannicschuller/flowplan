"use client";
// PDF templates (#1206): the editor of a workspace's or a database's Typst
// templates – the list, name, logo, "default for this database", the Typst
// source, and a live preview with sample data or a real record (pdf.js
// draws the PDF the server makes, modules/pdf/ui/pdf-viewer.tsx). Compiler
// messages come with their line and column; a click puts the cursor there.
// Opened from the database's export menu and from Settings → Workspace →
// Print / PDF; only people who may change templates there get it.
import { useCallback, useId, useRef, useState } from "react";
import { z } from "zod";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import {
  FloppyDisk,
  Plus,
  Star,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api, reportError } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { loadPdfFile, renderPage } from "@/modules/ui/ui/pdf-loader";
import { serverMessage } from "@/modules/i18n/server-message";

export type PdfTemplateItem = {
  id: string;
  workspaceId: string;
  databaseId: string | null;
  name: string;
  source: string;
  logo: string;
  isDefault: boolean;
  version: number;
  canEdit: boolean;
};
type Diagnostic = {
  line: number | null;
  column: number | null;
  message: string;
  severity: "error" | "warning";
};
type Draft = {
  id?: string;
  name: string;
  source: string;
  logo: string;
  isDefault: boolean;
  version?: number;
  databaseId: string | null;
};
// A preview the server refused: its message or the compiler's diagnostics.
const previewFailure = z.object({
  error: z.string().optional(),
  diagnostics: z
    .array(
      z.object({
        line: z.number().nullable(),
        column: z.number().nullable(),
        message: z.string(),
        severity: z.enum(["error", "warning"]),
      }),
    )
    .optional(),
});
// What the preview compiles: the draft, with a real record or sample data.
type PreviewRequest = { workspaceId: string; databaseId: string | null; source: string; logo: string; rowId?: string };
const PREVIEW_PAGES = 3;
const PREVIEW_WIDTH = 280;

// The list of a scope's templates (for the PDF dialog too).
export async function listPdfTemplates(
  scope: { workspaceId?: string; databaseId?: string | null },
  full = false,
) {
  return await api<{ templates: PdfTemplateItem[]; starter: string }>(
    "/api/command",
    {
      action: "pdfTemplate.list",
      ...(scope.databaseId
        ? { databaseId: scope.databaseId }
        : { workspaceId: scope.workspaceId }),
      full,
    },
  );
}

export function PdfTemplateEditor({
  workspaceId,
  databaseId = null,
  records = [],
  onClose,
}: {
  workspaceId: string;
  // A database's templates; without it the workspace's.
  databaseId?: string | null;
  // Records to preview with (the view's first ones): id and title.
  records?: { id: string; title: string }[];
  onClose: () => void;
}) {
  const t = useT();
  const sourceId = useId();
  const [templates, setTemplates] = useState<PdfTemplateItem[]>([]);
  const [starter, setStarter] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState("");
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [previewError, setPreviewError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [pages, setPages] = useState(0);
  // Phones (one column): the source or the preview, switched above them.
  const [pane, setPane] = useState<"source" | "preview">("source");
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const textarea = useRef<HTMLTextAreaElement>(null);
  // The previews one after the other: the server makes one PDF per person
  // at a time, so the next waits until the last has answered.
  const previewTurn = useRef<Promise<void>>(Promise.resolve());
  const own = (template: PdfTemplateItem) =>
    databaseId ? template.databaseId === databaseId : !template.databaseId;

  const load = useCallback(
    async (select?: string) => {
      const result = await listPdfTemplates({ workspaceId, databaseId }, true);
      setTemplates(result.templates);
      setStarter(result.starter);
      const mine = result.templates.filter((template) =>
        databaseId ? template.databaseId === databaseId : !template.databaseId,
      );
      const chosen = mine.find((template) => template.id === select) || mine[0];
      const next: Draft = chosen
        ? {
            id: chosen.id,
            name: chosen.name,
            source: chosen.source,
            logo: chosen.logo,
            isDefault: chosen.isDefault,
            version: chosen.version,
            databaseId: chosen.databaseId,
          }
        : {
            name: t("Neue Vorlage", "New template"),
            source: result.starter,
            logo: "",
            isDefault: !!databaseId,
            databaseId,
          };
      setDraft(next);
      setSaved(JSON.stringify(next));
    },
    [workspaceId, databaseId, t],
  );
  const firstLoad = useCallback(() => load(), [load]);
  useAbortableTask(firstLoad, { onError: reportError });

  // The preview: shortly after the last change; a newer draft replaces it.
  const draftSource = draft?.source,
    draftLogo = draft?.logo;
  const previewTask = useCallback(
    async (signal: AbortSignal) => {
      if (draftSource === undefined) return null;
      const request: PreviewRequest = { workspaceId, databaseId, source: draftSource, logo: draftLogo ?? "" };
      if (sample) request.rowId = sample;
      const show = async () => {
        if (signal.aborted) return null;
        // Not aborted once sent: the server would still be making that PDF
        // when the next request arrives, and refuse it.
        const response = await fetch("/api/pdf-templates/preview", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        });
        if (!response.ok) return { failure: previewFailure.safeParse(await response.json().catch(() => ({}))).data ?? {} };
        const file = await response.blob();
        return signal.aborted ? null : { doc: await loadPdfFile(file) };
      };
      const shown = previewTurn.current.then(show);
      previewTurn.current = shown.then(() => {}, (cause) => console.warn("PDF template preview failed", cause));
      return shown;
    },
    [draftSource, draftLogo, sample, workspaceId, databaseId],
  );
  useAbortableTask(previewTask, {
    delay: 700,
    onStart: () => setPreviewing(true),
    onSuccess: (result) => {
      setPreviewing(false);
      if (!result) return;
      const { failure, doc } = result;
      if (failure) {
        setDiagnostics(failure.diagnostics || []);
        setPreviewError(
          failure.diagnostics?.length
            ? ""
            : serverMessage(failure.error) ||
                t("Die Vorschau ist fehlgeschlagen.", "The preview failed."),
        );
        return;
      }
      if (!doc) return;
      setDiagnostics([]);
      setPreviewError("");
      const count = Math.min(PREVIEW_PAGES, doc.numPages);
      setPages(count);
      // The canvases appear with the next render.
      requestAnimationFrame(() => {
        for (let n = 1; n <= count; n++) {
          const canvas = canvases.current[n - 1];
          if (canvas)
            renderPage(doc, n, canvas, PREVIEW_WIDTH).catch((cause) => console.warn("PDF template preview: a page could not be drawn", cause));
        }
      });
    },
    onError: (error) => {
      setPreviewing(false);
      setPreviewError(error.message);
    },
  });

  const editable =
    !draft?.id ||
    templates.find((template) => template.id === draft.id)?.canEdit !== false;
  const changed = !!draft && JSON.stringify(draft) !== saved;
  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      const result = await api<PdfTemplateItem>("/api/command", {
        action: "pdfTemplate.save",
        template: {
          ...(draft.id
            ? { id: draft.id, version: draft.version }
            : { workspaceId, databaseId }),
          name: draft.name,
          source: draft.source,
          logo: draft.logo,
          isDefault: draft.isDefault,
        },
      });
      await load(result.id);
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (
      !draft?.id ||
      !(await confirmDanger(
        t(
          `PDF-Vorlage „${draft.name}“ löschen?`,
          `Delete the PDF template “${draft.name}”?`,
        ),
        t("Löschen", "Delete"),
      ))
    )
      return;
    setBusy(true);
    try {
      await api("/api/command", { action: "pdfTemplate.delete", id: draft.id });
      await load();
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  // A message's place in the source: the cursor goes there.
  function goTo(line: number | null, column: number | null) {
    const area = textarea.current;
    if (!area || !line) return;
    const lines = area.value.split("\n");
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++)
      offset += lines[i].length + 1;
    offset += Math.max(0, (column || 1) - 1);
    area.focus();
    area.setSelectionRange(offset, offset);
  }
  const set = (patch: Partial<Draft>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));
  const list = templates.filter(own);
  const logoKind = !draft?.logo
    ? ""
    : draft.logo === "workspace"
      ? "workspace"
      : "file";

  return (
    <Modal sheet={false}
      open
      wide
      onClose={onClose}
      title={t("PDF-Vorlagen", "PDF templates")}
      className="pdf-template-editor"
    >
      <div
        className="segmented pdf-template-panes"
        role="group"
        aria-label={t("Anzeigen", "Show")}
      >
        {(
          [
            ["source", t("Quelltext", "Source||code")],
            ["preview", t("Vorschau", "Preview")],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={pane === value}
            className={pane === value ? "selected" : ""}
            onClick={() => setPane(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="pdf-template-layout" data-pane={pane}>
        <nav
          className="pdf-template-list"
          aria-label={t("Vorlagen", "Templates")}
        >
          {list.map((template) => (
            <button
              key={template.id}
              type="button"
              className="pdf-template-entry"
              aria-current={draft?.id === template.id || undefined}
              onClick={() => {
                const next = {
                  id: template.id,
                  name: template.name,
                  source: template.source,
                  logo: template.logo,
                  isDefault: template.isDefault,
                  version: template.version,
                  databaseId: template.databaseId,
                };
                setDraft(next);
                setSaved(JSON.stringify(next));
              }}
            >
              {template.isDefault && (
                <Star
                  size={13}
                  weight="fill"
                  aria-label={t("Standard", "Default")}
                />
              )}{" "}
              {template.name}
            </button>
          ))}
          <button
            type="button"
            className="text-button"
            onClick={() => {
              const next: Draft = {
                name: t("Neue Vorlage", "New template"),
                source: starter,
                logo: "",
                isDefault: !!databaseId && !list.length,
                databaseId,
              };
              setDraft(next);
              setSaved("");
            }}
          >
            <Plus size={14} aria-hidden /> {t("Neue Vorlage", "New template")}
          </button>
        </nav>
        {draft && (
          <form
            className="pdf-template-form"
            onSubmit={(event) => {
              event.preventDefault();
              save().catch(reportError);
            }}
          >
            <label className="pdf-template-field">
              <span>{t("Name", "Name")}</span>
              <input
                value={draft.name}
                maxLength={80}
                disabled={!editable}
                onChange={(e) => set({ name: e.target.value })}
              />
            </label>
            <div className="pdf-template-row">
              <label className="pdf-template-field">
                <span>{t("Logo", "Logo")}</span>
                <Select
                  value={logoKind}
                  disabled={!editable}
                  onChange={(e) =>
                    set({
                      logo:
                        e.target.value === "workspace"
                          ? "workspace"
                          : e.target.value === "file"
                            ? draft.logo.startsWith("/api/files/")
                              ? draft.logo
                              : "/api/files/"
                            : "",
                    })
                  }
                >
                  <option value="">{t("Kein Logo", "No logo")}</option>
                  <option value="workspace">
                    {t("Logo des Arbeitsbereichs", "The workspace's logo")}
                  </option>
                  <option value="file">
                    {t("Bild aus Flowplan …", "Picture from Flowplan …")}
                  </option>
                </Select>
              </label>
              {logoKind === "file" && (
                <label className="pdf-template-field">
                  <span>{t("Adresse des Bildes", "Picture address")}</span>
                  <input
                    value={draft.logo}
                    placeholder="/api/files/…"
                    disabled={!editable}
                    onChange={(e) => {
                      // A copied link of a picture, with or without the host.
                      const match = /\/api\/files\/[0-9a-f-]{36}/i.exec(
                        e.target.value,
                      );
                      set({
                        logo: match ? match[0] : e.target.value.slice(0, 60),
                      });
                    }}
                  />
                </label>
              )}
              {databaseId && (
                <label className="pdf-template-check">
                  <input
                    type="checkbox"
                    checked={draft.isDefault}
                    disabled={!editable}
                    onChange={(e) => set({ isDefault: e.target.checked })}
                  />
                  {t(
                    "Standard für diese Datenbank",
                    "Default for this database",
                  )}
                </label>
              )}
            </div>
            <label className="pdf-template-field" htmlFor={sourceId}>
              <span>{t("Typst-Quelltext", "Typst source")}</span>
            </label>
            <textarea
              id={sourceId}
              ref={textarea}
              className="pdf-template-source"
              spellCheck={false}
              wrap="off"
              autoCapitalize="off"
              autoCorrect="off"
              value={draft.source}
              readOnly={!editable}
              onChange={(e) => set({ source: e.target.value })}
            />
            {diagnostics.length > 0 && (
              <ul className="pdf-template-errors" role="alert">
                {diagnostics.map((d, index) => (
                  <li key={index}>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => goTo(d.line, d.column)}
                    >
                      <WarningCircle size={14} aria-hidden />
                      {d.line
                        ? t(
                            `Zeile ${d.line}, Spalte ${d.column}`,
                            `Line ${d.line}, column ${d.column}`,
                          )
                        : t("Vorlage", "Template")}
                    </button>{" "}
                    {d.message}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">
              {t(
                "Die Vorlage bekommt die Daten als data (aus /data.json): data.page oder data.records mit allen Eigenschaften, die die exportierende Person lesen darf. Hilfen: flowplan-style, content(), properties(), records-table(), value(), logo().",
                "The template gets the data as data (from /data.json): data.page or data.records with every property the exporting person may read. Helpers: flowplan-style, content(), properties(), records-table(), value(), logo().",
              )}
            </p>
            <div className="modal-actions">
              {draft.id && editable && (
                <button
                  type="button"
                  className="button danger"
                  disabled={busy}
                  onClick={() => {
                    remove().catch(reportError);
                  }}
                >
                  <Trash size={15} aria-hidden /> {t("Löschen", "Delete")}
                </button>
              )}
              <button type="button" className="button" onClick={onClose}>
                {t("Schließen", "Close")}
              </button>
              {editable && (
                <button
                  className="button primary"
                  disabled={
                    busy || !draft.name.trim() || (!changed && !!draft.id)
                  }
                >
                  <FloppyDisk size={15} aria-hidden /> {t("Speichern", "Save")}
                </button>
              )}
            </div>
          </form>
        )}
        <section
          className="pdf-template-preview"
          aria-label={t("Vorschau", "Preview")}
          aria-busy={previewing || undefined}
        >
          <label className="pdf-template-field">
            <span>{t("Vorschau mit", "Preview with")}</span>
            <Select value={sample} onChange={(e) => setSample(e.target.value)}>
              <option value="">{t("Beispieldaten", "Sample data")}</option>
              {records.slice(0, 50).map((record) => (
                <option key={record.id} value={record.id}>
                  {record.title || t("Ohne Titel", "Untitled")}
                </option>
              ))}
            </Select>
          </label>
          {previewError && (
            <p className="math-validation" role="alert">
              {previewError}
            </p>
          )}
          <div
            className={`pdf-template-pages${diagnostics.length ? " stale" : ""}`}
          >
            {Array.from({ length: pages }, (_, index) => (
              <canvas
                key={index}
                ref={(el) => {
                  canvases.current[index] = el;
                }}
                className="pdf-template-page"
              />
            ))}
          </div>
        </section>
      </div>
    </Modal>
  );
}
