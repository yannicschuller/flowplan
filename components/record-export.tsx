"use client";
// Export menus for databases and single records: CSV of the current view,
// Markdown (with frontmatter) as one file or as a ZIP with files, and for a
// record also Print / PDF.
import { safeCollisionPadding } from "./safe-area";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { BellRinging, DotsThree, DownloadSimple, FileCsv, FileDoc, FileText, FileZip, NotePencil, Printer, QrCode, Sparkle, SquaresFour } from "@phosphor-icons/react";
import { openPageReminder } from "./page-reminder-open";
import { useState } from "react";
import { serverMessage } from "@/lib/server-message";
import { flushOpenDocuments } from "@/lib/document-flush";
import { exportName } from "@/lib/export-name";
import { useT } from "./i18n";
import { downloadBlob } from "./ui";
import { printPage } from "./print-page";
import { requestPrint } from "./print-dialog";
import { docxUrl, downloadExport } from "./export-download";

export async function downloadMarkdown(pageId: string, title: string, format: "markdown" | "zip", rowId?: string) {
  await flushOpenDocuments();
  const response = await fetch("/api/markdown-export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pageId, format, includeSubpages: false, ...(rowId ? { rowId } : {}) }),
  });
  if (!response.ok) throw new Error(serverMessage((await response.json().catch(() => ({}))).error) || "Export failed.");
  downloadBlob(`${exportName(title)}.${format === "zip" ? "zip" : "md"}`, await response.blob());
}

// The database toolbar: one "Export" menu instead of a lone CSV button.
export function DatabaseExportMenu({
  pageId,
  title,
  onCsv,
  onError,
  onQrLabels,
}: {
  pageId: string;
  title: string;
  onCsv: () => void;
  onError: (message: string) => void;
  // "QR-Etiketten drucken …" (components/qr-labels.tsx, #448).
  onQrLabels?: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const run = (format: "markdown" | "zip") => () => void downloadMarkdown(pageId, title, format).catch((e) => onError((e as Error).message));
  // Word takes a moment for a large database: the entry says so meanwhile.
  const word = () => {
    setBusy(true);
    void downloadExport(docxUrl(pageId), `${exportName(title)}.docx`)
      .catch((e) => onError((e as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button title={t("Exportieren", "Export")} aria-label={t("Exportieren", "Export")} aria-busy={busy || undefined}>
          <DownloadSimple size={17} />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
          <Dropdown.Item className="dropdown-item" onSelect={onCsv}>
            <FileCsv />
            {t("CSV (aktuelle Ansicht)", "CSV (current view)")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" onSelect={run("zip")}>
            <FileZip />
            {t("Markdown mit Dateien (.zip)", "Markdown with files (.zip)")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" onSelect={run("markdown")}>
            <FileText />
            Markdown (.md)
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" disabled={busy} onSelect={word}>
            <FileDoc />
            {busy ? t("Word wird erstellt …", "Creating Word file …") : t("Als Word (DOCX)", "As Word (DOCX)")}
          </Dropdown.Item>
          {onQrLabels && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item" onSelect={onQrLabels}>
                <QrCode />
                {t("QR-Etiketten drucken …", "Print QR labels …")}
              </Dropdown.Item>
            </>
          )}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

// The record header: export one record or print it, or turn it into a page.
export function RecordExportMenu({
  pageId,
  rowId,
  title,
  printRoot,
  onError,
  onToPage,
  onApplyTemplate,
  onQr,
  onSuggestTitle,
}: {
  pageId: string;
  rowId: string;
  title: string;
  printRoot: () => HTMLElement | null;
  onError: (message: string) => void;
  onToPage?: () => void;
  // "Vorlage anwenden …" (components/apply-template.tsx).
  onApplyTemplate?: () => void;
  // The record's QR code (components/item-qr.tsx, #448).
  onQr?: () => void;
  // "Titel mit KI vorschlagen" (#805, components/ai-title-suggest.tsx).
  onSuggestTitle?: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const run = (format: "markdown" | "zip") => () =>
    void downloadMarkdown(pageId, title, format, rowId).catch((e) => onError((e as Error).message));
  const word = () => {
    setBusy(true);
    void downloadExport(docxUrl(pageId, rowId), `${exportName(title)}.docx`)
      .catch((e) => onError((e as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button type="button" className="icon-button" aria-label={t("Weitere Aktionen", "More actions")} title={t("Weitere Aktionen", "More actions")} aria-busy={busy || undefined}>
          <DotsThree size={17} />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
          <Dropdown.Item className="dropdown-item" onSelect={run("markdown")}>
            <FileText />
            {t("Als Markdown exportieren (.md)", "Export as Markdown (.md)")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" onSelect={run("zip")}>
            <FileZip />
            {t("Markdown mit Dateien (.zip)", "Markdown with files (.zip)")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" disabled={busy} onSelect={word}>
            <FileDoc />
            {busy ? t("Word wird erstellt …", "Creating Word file …") : t("Als Word exportieren (DOCX)", "Export as Word (DOCX)")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" onSelect={() => requestPrint({ kind: "page", run: (options) => printPage(printRoot() || undefined, options) })}>
            <Printer />
            {t("Drucken / PDF", "Print / PDF")}
          </Dropdown.Item>
          {onQr && (
            <Dropdown.Item className="dropdown-item" onSelect={onQr}>
              <QrCode />
              {t("QR-Code", "QR code")}
            </Dropdown.Item>
          )}
          {/* A reminder of this record for oneself (#810). */}
          <Dropdown.Item className="dropdown-item" onSelect={() => openPageReminder({ pageId, rowId, title })}>
            <BellRinging />
            {t("Erinnern …", "Remind me …")}
          </Dropdown.Item>
          {(onToPage || onApplyTemplate || onSuggestTitle) && <Dropdown.Separator className="dropdown-separator" />}
          {onSuggestTitle && (
            <Dropdown.Item className="dropdown-item" onSelect={onSuggestTitle}>
              <Sparkle />
              {t("Titel mit KI vorschlagen", "Suggest a title with AI")}
            </Dropdown.Item>
          )}
          {onApplyTemplate && (
            <Dropdown.Item className="dropdown-item" onSelect={onApplyTemplate}>
              <SquaresFour />
              {t("Vorlage anwenden …", "Apply template …")}
            </Dropdown.Item>
          )}
          {onToPage && (
            <Dropdown.Item className="dropdown-item" onSelect={onToPage}>
              <NotePencil />
              {t("In Seite umwandeln …", "Turn into page …")}
            </Dropdown.Item>
          )}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
