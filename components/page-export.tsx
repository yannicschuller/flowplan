"use client";
import { useT } from "./i18n";
import { Select } from "./select";
import { useId, useState } from "react";
import { download as downloadText, Modal } from "./ui";
import { showToast } from "./toast";
import { flushOpenDocuments } from "@/lib/document-flush";
import { exportName } from "@/lib/export-name";
import { docxUrl, downloadPdf, epubUrl, exportText, pageMarkdown, pdfUrl, prepareExport, prepareLargeExport, prepareMarkdown, printExport, textExportUrl } from "./export-download";
import { ExportProgress, useExportRun } from "./export-run";
import { requestPrint, type PrintRequest } from "./print-dialog";
import { showCopyRefused } from "./copy-refused";
import { absoluteLinks, copyExport, storeDestination, storedDestination, type ExportDestination as Destination } from "@/lib/export-clipboard";

// The page's own export of the open editor: HTML of a document (`html`
// is the fragment for rich-text pasting), JSON of a database.
export type LegacyExport = { name: string; text: string; mime: string; html?: string };
// Text formats can also go to the clipboard (#220); the others are files.
const TEXT_FORMATS = new Set(["markdown", "jira", "confluence", "legacy"]);
export function PageExportDialog({
  page,
  onClose,
  legacy,
}: {
  page: { id: string; title: string; kind: string };
  onClose: () => void;
  // A document builds its HTML with lib/document-html.ts, loaded then.
  legacy: () => LegacyExport | Promise<LegacyExport>;
}) {
  const t = useT();
  const radioName = useId();
  const [format, setFormat] = useState("markdown"),
    [destination, setDestination] = useState<Destination>(storedDestination),
    [children, setChildren] = useState(false),
    [treeChildren, setTreeChildren] = useState(true),
    [history, setHistory] = useState(false),
    [error, setError] = useState("");
  const { busy, stage, run, cancel } = useExportRun(onClose);
  const tree = format === "pdf" || format === "pdf-file" || format === "epub";
  const textFormat = TEXT_FORMATS.has(format);
  const toClipboard = textFormat && destination === "clipboard";
  const htmlLegacy = format === "legacy" && page.kind === "document";
  function chooseDestination(value: Destination) {
    setDestination(value);
    storeDestination(value);
  }
  // The text of a text format, fetched (or built) after open changes are saved.
  async function text(signal?: AbortSignal): Promise<{ text: string; html?: string }> {
    if (format === "legacy") {
      await flushOpenDocuments();
      const result = await legacy();
      const origin = window.location.origin;
      return { text: absoluteLinks(result.text, origin), html: result.html === undefined ? undefined : absoluteLinks(result.html, origin) };
    }
    if (format === "jira" || format === "confluence") return { text: await exportText(textExportUrl(format, page.id), { signal }) };
    return { text: await pageMarkdown(page.id, signal) };
  }
  async function start() {
    setError("");
    // The clipboard is asked right away, while the click still counts as
    // the person's own action (Safari and the iPhone app refuse it later);
    // the text follows once the server has it.
    if (toClipboard)
      return await run(async ({ signal }) => {
        const refused = await copyExport(text(signal), htmlLegacy);
        // Not taken by the browser: the text to copy by hand, in the dialog.
        if (refused !== null) return showCopyRefused(refused);
        return () => void showToast({ text: t("In die Zwischenablage kopiert.", "Copied to the clipboard.") });
      });
    const name = exportName(page.title),
      tree = { pageId: page.id, children: treeChildren };
    const print = (request: Pick<PrintRequest, "kind" | "download" | "run">) => {
      onClose();
      requestPrint(request);
    };
    // The print options (#215) first: then the browser's print dialog, or the
    // PDF file from the server (#1205).
    if (format === "pdf") return print({ kind: "book", run: (options, _template, watch) => printExport(pdfUrl(tree), options, watch) });
    if (format === "pdf-file") return print({ kind: treeChildren ? "book" : "page", download: true, run: (options, _template, watch) => downloadPdf(tree, options, `${name}.pdf`, null, watch) });
    await run(async (watch) => {
      if (format === "legacy") {
        await flushOpenDocuments();
        const result = await legacy();
        return () => downloadText(result.name, result.text, result.mime);
      }
      if (format === "docx") return await prepareExport(docxUrl(page.id), `${name}.docx`, watch);
      if (format === "epub") return treeChildren ? await prepareLargeExport(epubUrl(tree), watch) : await prepareExport(epubUrl(tree), `${name}.epub`, watch);
      if (format === "jira") return await prepareExport(textExportUrl("jira", page.id), `${name}.jira.txt`, watch);
      if (format === "confluence") return await prepareExport(textExportUrl("confluence", page.id), `${name}.confluence.xhtml`, watch);
      const zip = format === "zip";
      return await prepareMarkdown({ pageId: page.id, format: zip ? "zip" : "markdown", includeSubpages: zip && children, history: zip && history }, page.title, watch);
    });
  }
  const failed = (error: unknown) =>
    setError(
      error instanceof Error
        ? error.message
        : toClipboard
          ? t("Kopieren fehlgeschlagen. Bitte erlaube den Zugriff auf die Zwischenablage.", "Copying failed. Please allow access to the clipboard.")
          : t("Export fehlgeschlagen. Versuche es noch einmal.", "Export failed. Try again."),
    );
  return (
    <Modal sheet
      open
      title={t("Seite exportieren", "Export page")}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void start().catch(failed);
        }}
      >
        <label>
          {t("Format", "Format")}
          <Select
            aria-label={t("Exportformat", "Export format")}
            value={format}
            disabled={busy}
            onChange={(event) => setFormat(event.target.value)}
          >
            <option value="markdown">Markdown (.md)</option>
            <option value="zip">{t("Markdown mit Dateien (.zip)", "Markdown with files (.zip)")}</option>
            <option value="docx">{t("Als Word (.docx)", "As Word (.docx)")}</option>
            <option value="pdf">{t("Als PDF (mit Unterseiten)", "As PDF (with sub-pages)")}</option>
            <option value="pdf-file">{t("Als PDF-Datei (.pdf)", "As PDF file (.pdf)")}</option>
            <option value="epub">{t("Als E-Book (.epub)", "As e-book (.epub)")}</option>
            <option value="jira">{t("Jira (Wiki-Markup)", "Jira (wiki markup)")}</option>
            <option value="confluence">{t("Confluence (Speicherformat)", "Confluence (storage format)")}</option>
            <option value="legacy">
              {page.kind === "document"
                ? "HTML (.html)"
                : t("Datenbank-JSON (.json)", "Database JSON (.json)")}
            </option>
          </Select>
        </label>
        {textFormat && (
          <div className="export-destination">
            <span id={`${radioName}-label`}>{t("Ziel", "Destination")}</span>
            <span className="segmented" role="radiogroup" aria-labelledby={`${radioName}-label`}>
              <label data-active={destination === "file"}>
                <input type="radio" name={radioName} checked={destination === "file"} disabled={busy} onChange={() => chooseDestination("file")} />
                {t("Datei", "File")}
              </label>
              <label data-active={destination === "clipboard"}>
                <input type="radio" name={radioName} checked={destination === "clipboard"} disabled={busy} onChange={() => chooseDestination("clipboard")} />
                {t("Zwischenablage", "Clipboard")}
              </label>
            </span>
          </div>
        )}
        {format === "zip" && (
          <label className="export-children">
            <input
              type="checkbox"
              checked={children}
              disabled={busy}
              onChange={(event) => setChildren(event.target.checked)}
            />
            {t("Zugängliche Unterseiten einschließen", "Include accessible sub-pages")}
          </label>
        )}
        {tree && (
          <label className="export-children">
            <input type="checkbox" checked={treeChildren} disabled={busy} onChange={(event) => setTreeChildren(event.target.checked)} />
            {t("Zugängliche Unterseiten einschließen", "Include accessible sub-pages")}
          </label>
        )}
        {format === "zip" && (
          <label className="export-children">
            <input type="checkbox" checked={history} disabled={busy} onChange={(event) => setHistory(event.target.checked)} />
            {t("Kommentare und frühere Versionen einschließen", "Include comments and earlier versions")}
          </label>
        )}
        <p className="muted">
          {format === "markdown"
            ? t("Eine Markdown-Datei. Datei- und Seitenlinks verweisen weiterhin auf Flowplan.", "One Markdown file. File and page links keep pointing to Flowplan.")
            : format === "zip"
              ? t("Lokale Anhänge und relative Links sind enthalten. Externe Medien bleiben Links.", "Local attachments and relative links are included. External media stay links.")
              : format === "docx"
                ? t(
                    "Ein Word-Dokument mit Überschriften, Listen, Aufgaben, Tabellen, Bildern, Hinweisen, Code und Fußnoten. Whiteboards und eingebettete Medien bleiben Links.",
                    "A Word document with headings, lists, tasks, tables, pictures, callouts, code and footnotes. Whiteboards and embedded media stay links.",
                  )
                : format === "pdf-file"
                  ? t(
                      "Eine PDF-Datei, die der Server erstellt – ohne Druckdialog, überall gleich. Mit Unterseiten: Deckblatt, Inhaltsverzeichnis und jede Seite als Kapitel.",
                      "A PDF file made by the server – no print dialog, the same everywhere. With sub-pages: a cover, a table of contents and every page as a chapter.",
                    )
                : format === "pdf"
                  ? t(
                      "Eine Druckansicht mit Deckblatt, Inhaltsverzeichnis und jeder Seite als Kapitel, die der Druckdialog als PDF sichert. Höchstens 200 Seiten.",
                      "A print view with a cover, a table of contents and every page as a chapter, which the print dialog saves as PDF. At most 200 pages.",
                    )
                  : format === "epub"
                    ? t(
                        "Ein E-Book mit jeder Seite als Kapitel, Bildern und Inhaltsverzeichnis – für Lesegeräte und E-Book-Apps. Höchstens 200 Seiten.",
                        "An e-book with every page as a chapter, pictures and a table of contents – for e-readers and e-book apps. At most 200 pages.",
                      )
                    : format === "jira"
                      ? t(
                          "Wiki-Markup für Jira-Beschreibungen und -Kommentare: Überschriften, Listen, Aufgaben, Tabellen, Code, Hinweise und Links. Nur diese Seite, ohne Unterseiten.",
                          "Wiki markup for Jira descriptions and comments: headings, lists, tasks, tables, code, callouts and links. This page only, without sub-pages.",
                        )
                      : format === "confluence"
                        ? t(
                            "Confluence-Speicherformat (XHTML) für den Quelltext-Editor oder die REST-API: Code-, Info- und Aufgaben-Makros, Tabellen und Bilder. Nur diese Seite, ohne Unterseiten.",
                            "Confluence storage format (XHTML) for the source editor or the REST API: code, info and task macros, tables and pictures. This page only, without sub-pages.",
                          )
                        : t("Das vorhandene Exportformat dieser Seite.", "This page's existing export format.")}
        </p>
        {toClipboard && (
          <p className="muted">
            {t(
              "Bilder und Anhänge kommen nicht mit: Sie bleiben Links auf Flowplan (vollständige Adressen), die nur mit Zugang zu Flowplan öffnen.",
              "Pictures and attachments do not come along: they stay links to Flowplan (full addresses) that open only with access to Flowplan.",
            )}
          </p>
        )}
        {page.kind === "database" && format !== "legacy" && (
          <p className="muted">
            {t("Enthält alle Datensätze, Eigenschaften und Datensatzdokumente, unabhängig von Ansichtfiltern. Im ZIP liegt zusätzlich eine CSV-Tabelle.", "Contains all records, properties and record documents regardless of view filters. The ZIP also contains a CSV table.")}
          </p>
        )}
        {stage ? (
          <ExportProgress stage={stage} />
        ) : (
          <p className="muted">
            {toClipboard
              ? t("Offene Dokumentänderungen werden vor dem Kopieren gespeichert.", "Open document changes are saved before copying.")
              : t("Offene Dokumentänderungen werden vor dem Download gespeichert.", "Open document changes are saved before the download.")}
          </p>
        )}
        {error && (
          <p role="alert" className="math-validation">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button
            type="button"
            className="button"
            onClick={busy ? cancel : onClose}
          >
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy} aria-busy={busy || undefined}>
            {busy
              ? toClipboard
                ? t("Wird kopiert …", "Copying …")
                : t("Export wird erstellt …", "Creating export …")
              : format === "pdf"
                ? t("Drucken / PDF", "Print / PDF")
                : format === "pdf-file"
                  ? t("Weiter", "Continue")
                : toClipboard
                  ? t("Kopieren", "Copy")
                  : t("Herunterladen", "Download")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
