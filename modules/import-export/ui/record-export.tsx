"use client";
// Export menus for databases and single records: CSV of the current view,
// Markdown (with frontmatter) as one file or as a ZIP with files, a PDF file
// made by the server (#1205: the view's records or the chosen ones), and
// for a record also Print / PDF.
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";
import { Article, BellRinging, CaretRight, Check, DotsThree, DownloadSimple, FileCsv, FileDoc, FilePdf, FileText, FileZip, NotePencil, Printer, QrCode, Sparkle, SquaresFour } from "@phosphor-icons/react";
import { openPageReminder } from "@/modules/notifications/ui/page-reminder-open";
import { Fragment, useState, type ReactNode } from "react";
import { actionMessage } from "./action-error";
import { checkResponse } from "@/modules/document-model/ui/export-fetch";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { exportName } from "@/modules/shared/export-name";
import { useT } from "@/modules/i18n/ui/i18n";
import { downloadBlob } from "@/modules/ui/ui/ui";
import { printPage } from "@/modules/ui/ui/print-page";
import { requestPrint } from "./print-dialog";
import { docxUrl, downloadExport, downloadPdf } from "./export-download";

export async function downloadMarkdown(pageId: string, title: string, format: "markdown" | "zip", rowId?: string) {
  await flushOpenDocuments();
  const response = await fetch("/api/markdown-export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pageId, format, includeSubpages: false, ...(!!rowId && { rowId }) }),
  });
  await checkResponse(response);
  downloadBlob(`${exportName(title)}.${format === "zip" ? "zip" : "md"}`, await response.blob());
}

// The database toolbar: one "Export" menu instead of a lone CSV button.
export function DatabaseExportMenu({
  pageId,
  title,
  onCsv,
  onError,
  onQrLabels,
  contentColumn,
  onPdf,
  selected = 0,
  onPdfTemplates,
  sub = false,
}: {
  // An entry of the toolbar's "…" menu with the formats as its submenu,
  // instead of a button of its own.
  sub?: boolean;
  pageId: string;
  title: string;
  // `content`: with the records' content as a last column (#1096).
  onCsv: (content: boolean) => void;
  onError: (message: string) => void;
  // "QR-Etiketten drucken …" (modules/databases/ui/qr-labels.tsx, #448).
  onQrLabels?: () => void;
  // Whether the CSV can carry the records' content ("Inhalt der Einträge
  // als Spalte"; not in an embedded view).
  contentColumn?: boolean;
  // "PDF herunterladen" (#1205): the view's records, or the selected ones
  // (`selected`: how many).
  onPdf?: () => void;
  selected?: number;
  // "PDF-Vorlagen …" (#1206): the database's templates, for its editors.
  onPdfTemplates?: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [withContent, setWithContent] = useState(false);
  const run = (format: "markdown" | "zip") => () => {
    downloadMarkdown(pageId, title, format).catch((e) => onError(actionMessage(e)));
  };
  // Word takes a moment for a large database: the entry says so meanwhile.
  const word = () => {
    setBusy(true);
    downloadExport(docxUrl(pageId), `${exportName(title)}.docx`)
      .catch((e) => onError(actionMessage(e)))
      .finally(() => setBusy(false));
  };
  const items = (
    <>
      <Dropdown.Item className="dropdown-item" onSelect={() => onCsv(!!contentColumn && withContent)}>
        <FileCsv />
        {t("CSV (aktuelle Ansicht)", "CSV (current view)")}
      </Dropdown.Item>
      {contentColumn && (
        // Stays open: the choice goes with the CSV above.
        <Dropdown.CheckboxItem
          className="dropdown-item"
          checked={withContent}
          title={t(
            "Fügt der CSV eine Spalte „Inhalt“ mit dem Text jedes Eintrags als Markdown hinzu.",
            "Adds a “Content” column with each record's text as Markdown to the CSV.",
          )}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(on) => setWithContent(on === true)}
        >
          <Article />
          <span>{t("Inhalt der Einträge als Spalte", "Records' content as a column")}</span>
          <Dropdown.ItemIndicator className="dropdown-hint">
            <Check size={14} aria-hidden />
          </Dropdown.ItemIndicator>
        </Dropdown.CheckboxItem>
      )}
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
      {onPdf && (
        <Dropdown.Item className="dropdown-item" onSelect={onPdf}>
          <FilePdf />
          {selected ? t(`PDF der ${selected} ausgewählten Einträge`, `PDF of the ${selected} selected records`) : t("PDF (aktuelle Ansicht)", "PDF (current view)")}
        </Dropdown.Item>
      )}
      {onPdfTemplates && (
        <Dropdown.Item className="dropdown-item" onSelect={onPdfTemplates}>
          <FilePdf />
          {t("PDF-Vorlagen …", "PDF templates …")}
        </Dropdown.Item>
      )}
      {onQrLabels && (
        <>
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Item className="dropdown-item" onSelect={onQrLabels}>
            <QrCode />
            {t("QR-Etiketten drucken …", "Print QR labels …")}
          </Dropdown.Item>
        </>
      )}
    </>
  );
  if (sub)
    return (
      <Dropdown.Sub>
        <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger" aria-busy={busy || undefined}>
          <DownloadSimple />
          <span>{t("Exportieren", "Export")}</span>
          <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
        </Dropdown.SubTrigger>
        <Dropdown.Portal>
          <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
            {items}
          </MenuSubContent>
        </Dropdown.Portal>
      </Dropdown.Sub>
    );
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button title={t("Exportieren", "Export")} aria-label={t("Exportieren", "Export")} aria-busy={busy || undefined}>
          <DownloadSimple size={17} />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
          {items}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export type RecordExportProps = {
  pageId: string;
  rowId: string;
  title: string;
  printRoot: () => HTMLElement | null;
  onError: (message: string) => void;
  onToPage?: () => void;
  // "Vorlage anwenden …" (modules/databases/ui/apply-template.tsx).
  onApplyTemplate?: () => void;
  // The record's QR code (modules/documents/ui/item-qr.tsx, #448).
  onQr?: () => void;
  // "Titel mit KI vorschlagen" (#805, modules/ai/ui/ai-title-suggest.tsx).
  onSuggestTitle?: () => void;
};
export type RecordMenuItem = { id: string; icon: ReactNode; label: string; run: () => void; disabled?: boolean; separator?: boolean };

// The entries of the record's "Weitere Aktionen": the menu below, and the
// ⋯ sheet of the full-screen record on phones (modules/screens/ui/database-phone.tsx).
// `separator`: a line before the entry.
export function useRecordExportItems({ pageId, rowId, title, printRoot, onError, onToPage, onApplyTemplate, onQr, onSuggestTitle }: RecordExportProps) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const run = (format: "markdown" | "zip") => () => {
    downloadMarkdown(pageId, title, format, rowId).catch((e) => onError(actionMessage(e)));
  };
  const word = () => {
    setBusy(true);
    downloadExport(docxUrl(pageId, rowId), `${exportName(title)}.docx`)
      .catch((e) => onError(actionMessage(e)))
      .finally(() => setBusy(false));
  };
  const items: RecordMenuItem[] = [
    { id: "markdown", icon: <FileText />, label: t("Als Markdown exportieren (.md)", "Export as Markdown (.md)"), run: run("markdown") },
    { id: "zip", icon: <FileZip />, label: t("Markdown mit Dateien (.zip)", "Markdown with files (.zip)"), run: run("zip") },
    { id: "word", icon: <FileDoc />, label: busy ? t("Word wird erstellt …", "Creating Word file …") : t("Als Word exportieren (DOCX)", "Export as Word (DOCX)"), run: word, disabled: busy },
    { id: "print", icon: <Printer />, label: t("Drucken / PDF", "Print / PDF"), run: () => requestPrint({ kind: "page", run: (options) => printPage(printRoot() || undefined, options) }) },
    // The record as a PDF file from the server (#1205).
    {
      id: "pdf",
      icon: <FilePdf />,
      label: t("PDF herunterladen", "Download PDF"),
      run: () =>
        requestPrint({
          kind: "page",
          download: true,
          templates: { databaseId: pageId },
          run: (options, templateId) => downloadPdf({ pageId, rowId }, options, `${exportName(title)}.pdf`, templateId),
        }),
    },
    ...(onQr ? [{ id: "qr", icon: <QrCode />, label: t("QR-Code", "QR code"), run: onQr }] : []),
    // A reminder of this record for oneself (#810).
    { id: "remind", icon: <BellRinging />, label: t("Erinnern …", "Remind me …"), run: () => openPageReminder({ pageId, rowId, title }) },
  ];
  const more: RecordMenuItem[] = [
    ...(onSuggestTitle ? [{ id: "suggest-title", icon: <Sparkle />, label: t("Titel mit KI vorschlagen", "Suggest a title with AI"), run: onSuggestTitle }] : []),
    ...(onApplyTemplate ? [{ id: "template", icon: <SquaresFour />, label: t("Vorlage anwenden …", "Apply template …"), run: onApplyTemplate }] : []),
    ...(onToPage ? [{ id: "to-page", icon: <NotePencil />, label: t("In Seite umwandeln …", "Turn into page …"), run: onToPage }] : []),
  ];
  if (more.length) more[0] = { ...more[0], separator: true };
  return { items: [...items, ...more], busy };
}

// The record header: export one record or print it, or turn it into a page.
export function RecordExportMenu(props: RecordExportProps) {
  const t = useT();
  const { items, busy } = useRecordExportItems(props);
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button type="button" className="icon-button" aria-label={t("Weitere Aktionen", "More actions")} title={t("Weitere Aktionen", "More actions")} aria-busy={busy || undefined}>
          <DotsThree size={17} />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
          {items.map((item) => (
            <Fragment key={item.id}>
              {item.separator && <Dropdown.Separator className="dropdown-separator" />}
              <Dropdown.Item className="dropdown-item" disabled={item.disabled} onSelect={item.run}>
                {item.icon}
                {item.label}
              </Dropdown.Item>
            </Fragment>
          ))}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
