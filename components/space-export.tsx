"use client";
// A whole space as one file: a Markdown ZIP (#33) with every top-level page
// in a folder of its own, a print view for a PDF, or an e-book – with what
// the person may read, sub-spaces included (#1708). From the space's row in the sidebar and from
// Settings → Data.
import { useState } from "react";
import { exportName } from "@/lib/export-name";
import { useT } from "./i18n";
import { Select } from "./select";
import { Modal } from "./ui";
import { downloadPdf, epubUrl, pdfUrl, prepareLargeExport, prepareMarkdown, printExport } from "./export-download";
import { ExportProgress, useExportRun } from "./export-run";
import { requestPrint, type PrintRequest } from "./print-dialog";

type SpaceChoice = { id: string; name: string; parent_id?: string | null };

export function SpaceExportDialog({ spaces, initial, onClose }: { spaces: SpaceChoice[]; initial?: string; onClose: () => void }) {
  const t = useT();
  const [spaceId, setSpaceId] = useState(initial || spaces[0]?.id || "");
  const [format, setFormat] = useState("zip");
  const [history, setHistory] = useState(false);
  const [error, setError] = useState("");
  const { busy, stage, run, cancel } = useExportRun(onClose);
  const space = spaces.find((s) => s.id === spaceId);
  async function download() {
    if (!space) return;
    setError("");
    const print = (request: Pick<PrintRequest, "download" | "run">) => {
      onClose();
      requestPrint({ kind: "book", ...request });
    };
    // The print options (#215) first: then the browser's print dialog, or the
    // PDF file from the server (#1205).
    if (format === "pdf") return print({ run: (options, _template, watch) => printExport(pdfUrl({ spaceId }), options, watch) });
    if (format === "pdf-file") return print({ download: true, run: (options, _template, watch) => downloadPdf({ spaceId }, options, `${exportName(space.name)}.pdf`, null, watch) });
    try {
      await run((watch) => (format === "epub" ? prepareLargeExport(epubUrl({ spaceId }), watch) : prepareMarkdown({ spaceId, format: "zip", history }, space.name, watch)));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Export fehlgeschlagen. Versuche es noch einmal.", "Export failed. Try again."));
    }
  }
  return (
    <Modal sheet open title={t("Bereich exportieren", "Export space")} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void download();
        }}
      >
        {spaces.length > 1 && (
          <label>
            {t("Bereich", "Space")}
            <Select aria-label={t("Bereich", "Space")} value={spaceId} disabled={busy} onChange={(event) => setSpaceId(event.target.value)}>
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label>
          {t("Format", "Format")}
          <Select aria-label={t("Exportformat", "Export format")} value={format} disabled={busy} onChange={(event) => setFormat(event.target.value)}>
            <option value="zip">{t("Bereich als Markdown (.zip)", "Space as Markdown (.zip)")}</option>
            <option value="pdf">{t("Bereich als PDF", "Space as PDF")}</option>
            <option value="pdf-file">{t("Bereich als PDF-Datei (.pdf)", "Space as PDF file (.pdf)")}</option>
            <option value="epub">{t("Bereich als E-Book (.epub)", "Space as e-book (.epub)")}</option>
          </Select>
        </label>
        {format === "zip" && (
          <label className="export-children">
            <input type="checkbox" checked={history} disabled={busy} onChange={(event) => setHistory(event.target.checked)} />
            {t("Kommentare und frühere Versionen einschließen", "Include comments and earlier versions")}
          </label>
        )}
        <p className="muted">
          {format === "zip"
            ? t(
                "Ein ZIP mit allen Seiten und Datenbanken des Bereichs, die du lesen darfst – jede Seite der obersten Ebene in einem eigenen Ordner, mit Anhängen und relativen Links. Private Einträge und Journale mit PIN anderer bleiben draußen.",
                "One ZIP with all pages and databases of the space you may read – every top-level page in a folder of its own, with attachments and relative links. Other people's private records and PIN-locked journals stay out.",
              )
            : format === "pdf-file"
              ? t(
                  "Eine PDF-Datei, die der Server erstellt – ohne Druckdialog: Deckblatt, Inhaltsverzeichnis und jede Seite des Bereichs als Kapitel. Enthalten ist, was du lesen darfst – höchstens 200 Seiten.",
                  "A PDF file made by the server – no print dialog: a cover, a table of contents and every page of the space as a chapter. It holds what you may read – at most 200 pages.",
                )
            : format === "pdf"
              ? t(
                  "Eine Druckansicht mit Deckblatt, Inhaltsverzeichnis und jeder Seite des Bereichs als Kapitel, die der Druckdialog als PDF sichert. Enthalten ist, was du lesen darfst – höchstens 200 Seiten.",
                  "A print view with a cover, a table of contents and every page of the space as a chapter, which the print dialog saves as PDF. It holds what you may read – at most 200 pages.",
                )
              : t(
                  "Ein E-Book mit jeder Seite des Bereichs als Kapitel, Bildern und Inhaltsverzeichnis. Enthalten ist, was du lesen darfst – höchstens 200 Seiten.",
                  "An e-book with every page of the space as a chapter, pictures and a table of contents. It holds what you may read – at most 200 pages.",
                )}
        </p>
        {spaces.some((s) => s.parent_id === spaceId) && (
          <p className="muted">
            {format === "zip"
              ? t(
                  "Alle Unterbereiche, die du lesen darfst, sind dabei – als Ordner im Ordner ihres übergeordneten Bereichs.",
                  "All sub-spaces you may read are included – as folders inside the folder of the space they sit in.",
                )
              : t("Alle Unterbereiche, die du lesen darfst, sind als eigene Teile dabei.", "All sub-spaces you may read are included as parts of their own.")}
          </p>
        )}
        {stage && <ExportProgress stage={stage} />}
        {space && !stage && format === "zip" && (
          <p className="muted small">
            {t("Für Skripte mit einem Lese-Token:", "For scripts with a read token:")} <code>{`POST /api/markdown-export {"spaceId":"${space.id}","format":"zip"}`}</code>
          </p>
        )}
        {space && !stage && format !== "zip" && (
          <p className="muted small">
            {t("Für Skripte mit einem Lese-Token:", "For scripts with a read token:")} <code>{`GET /api/export/${format}?space=${space.id}`}</code>
          </p>
        )}
        {error && (
          <p role="alert" className="math-validation">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={busy ? cancel : onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !space} aria-busy={busy || undefined}>
            {busy
              ? t("Export wird erstellt …", "Creating export …")
              : format === "pdf"
                ? t("Drucken / PDF", "Print / PDF")
                : format === "pdf-file"
                  ? t("Weiter", "Continue")
                  : t("Herunterladen", "Download")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
