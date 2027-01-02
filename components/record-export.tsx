"use client";
// The export menu of a database and the export entries of a record's menu:
// CSV of the current view, Markdown (with frontmatter) as one file or as a
// ZIP with files, a PDF file made by the server (#1205: the view's records
// or the chosen ones), and for an open record also Print / PDF.
import { safeCollisionPadding } from "./safe-area";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import { Article, Check, DownloadSimple, FileCsv, FileDoc, FilePdf, FileText, FileZip, Printer, QrCode } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { serverMessage } from "@/lib/server-message";
import { flushOpenDocuments } from "@/lib/document-flush";
import { exportName } from "@/lib/export-name";
import { useT } from "./i18n";
import { printPage } from "./print-page";
import { requestPrint } from "./print-dialog";
import type { RecordMenuEntry } from "./record-menu";
import { docxUrl, downloadExport, downloadPdf, prepareMarkdown } from "./export-download";

export async function downloadMarkdown(pageId: string, title: string, format: "markdown" | "zip", rowId?: string) {
  (await prepareMarkdown({ pageId, format, ...(rowId ? { rowId } : {}) }, title))();
}

type Busy = "markdown" | "zip" | "word";
// The entries of a database's export menu; `busy`: Word is being made.
export function useDatabaseExport({
  pageId,
  title,
  onCsv,
  onError,
  onQrLabels,
  contentColumn,
  onPdf,
  selected = 0,
  onPdfTemplates,
}: {
  pageId: string;
  title: string;
  // `content`: with the records' content as a last column (#1096).
  onCsv: (content: boolean) => void;
  onError: (message: string) => void;
  // "QR-Etiketten drucken …" (components/qr-labels.tsx, #448).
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
}): { items: ReactNode; busy: boolean } {
  const t = useT();
  const [busy, setBusy] = useState<Busy | null>(null);
  const [withContent, setWithContent] = useState(false);
  // A large database takes a moment: the entry says so meanwhile, and is
  // not started twice.
  const during = (what: Busy, work: () => Promise<void>) => () => {
    setBusy(what);
    void work()
      .catch((e) => onError((e as Error).message))
      .finally(() => setBusy(null));
  };
  const run = (format: "markdown" | "zip") => during(format, () => downloadMarkdown(pageId, title, format));
  const word = during("word", () => downloadExport(docxUrl(pageId), `${exportName(title)}.docx`));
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
      <Dropdown.Item className="dropdown-item" disabled={!!busy} onSelect={run("zip")}>
        <FileZip />
        {busy === "zip" ? t("Export wird erstellt …", "Creating export …") : t("Markdown mit Dateien (.zip)", "Markdown with files (.zip)")}
      </Dropdown.Item>
      <Dropdown.Item className="dropdown-item" disabled={!!busy} onSelect={run("markdown")}>
        <FileText />
        {busy === "markdown" ? t("Export wird erstellt …", "Creating export …") : "Markdown (.md)"}
      </Dropdown.Item>
      <Dropdown.Item className="dropdown-item" disabled={!!busy} onSelect={word}>
        <FileDoc />
        {busy === "word" ? t("Word wird erstellt …", "Creating Word file …") : t("Als Word (.docx)", "As Word (.docx)")}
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
  return { items, busy: !!busy };
}

// The database toolbar: one "Export" menu instead of a lone CSV button.
export function DatabaseExportMenu(props: Parameters<typeof useDatabaseExport>[0]) {
  const t = useT();
  const { items, busy } = useDatabaseExport(props);
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button title={t("Exportieren", "Export")} aria-label={t("Exportieren", "Export")} aria-busy={!!busy || undefined}>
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

// One record: `printRoot` only while it is open, where there is something to print.
export type RecordExports = {
  pageId: string;
  rowId: string;
  title: string;
  printRoot?: () => HTMLElement | null;
  onError: (message: string) => void;
};

// The export entries of a record's menu (components/record-menu.tsx).
export function useRecordExports(record: RecordExports | undefined) {
  const t = useT();
  const [busy, setBusy] = useState<Busy | null>(null);
  if (!record) return { items: [] as RecordMenuEntry[], busy: false };
  const { pageId, rowId, title, printRoot, onError } = record;
  const during = (what: Busy, work: () => Promise<void>) => () => {
    setBusy(what);
    void work()
      .catch((e) => onError((e as Error).message))
      .finally(() => setBusy(null));
  };
  const run = (format: "markdown" | "zip") => during(format, () => downloadMarkdown(pageId, title, format, rowId));
  const word = during("word", () => downloadExport(docxUrl(pageId, rowId), `${exportName(title)}.docx`));
  const items: RecordMenuEntry[] = [
    { id: "markdown", icon: <FileText />, label: busy === "markdown" ? t("Export wird erstellt …", "Creating export …") : t("Als Markdown exportieren (.md)", "Export as Markdown (.md)"), run: run("markdown"), disabled: !!busy },
    { id: "zip", icon: <FileZip />, label: busy === "zip" ? t("Export wird erstellt …", "Creating export …") : t("Markdown mit Dateien (.zip)", "Markdown with files (.zip)"), run: run("zip"), disabled: !!busy },
    { id: "word", icon: <FileDoc />, label: busy === "word" ? t("Word wird erstellt …", "Creating Word file …") : t("Als Word exportieren (.docx)", "Export as Word (.docx)"), run: word, disabled: !!busy },
    ...(printRoot ? [{ id: "print", icon: <Printer />, label: t("Drucken / PDF", "Print / PDF"), run: () => requestPrint({ kind: "page", run: (options) => printPage(printRoot() || undefined, options) }) }] : []),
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
          run: (options, templateId, watch) => downloadPdf({ pageId, rowId }, options, `${exportName(title)}.pdf`, templateId, watch),
        }),
    },
  ];
  return { items, busy: !!busy };
}
