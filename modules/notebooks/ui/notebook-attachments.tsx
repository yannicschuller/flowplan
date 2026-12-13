"use client";
// PDFs attached to a notebook without becoming sheets (#392, modules/notebooks/notebook.ts
// notebooks.attachments): a strip above the sheets; a tap opens one in the
// side panel beside the sheets (modules/pdf/ui/pdf-panel.tsx), where it is read,
// annotated and cut from while writing. And the captions of pictures taken
// from a PDF page (InkImage.source): a chip below the picture that opens
// the panel at that page.
import { FilePdf, SidebarSimple, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { openPdfPanel } from "@/modules/ui/ui/pdf-loader";
import { clipHref } from "@/modules/ui/pdf-clip";
import type { PageSize } from "@/modules/shared/ink/coords";
import type { InkItem } from "@/modules/shared/ink/model";
import type { NotebookAttachment } from "@/modules/notebooks/notebook";

export function NotebookAttachments({
  attachments,
  fileUrl,
  canEdit,
  onDetach,
}: {
  attachments: NotebookAttachment[];
  fileUrl: (file: string) => string;
  canEdit: boolean;
  onDetach: (fileId: string) => void;
}) {
  const t = useT();
  if (!attachments.length) return null;
  return (
    <div className="notebook-attachments" role="group" aria-label={t("Anhänge", "Attachments")}>
      <span className="notebook-attachments-label flex-none text-muted-foreground [font-size:var(--text-sm)] [font-weight:600]">{t("Anhänge", "Attachments")}</span>
      {attachments.map((a) => (
        <span key={a.id} className="notebook-attachment inline-flex flex-none items-center gap-fixed-6 max-w-fixed-240 h-fixed-30 p-[0_theme(--spacing-fixed-4)_0_theme(--spacing-fixed-10)] [background:var(--sidebar)] text-foreground [font-size:var(--text-md)]" data-pdf-src={fileUrl(a.id)} data-pdf={a.name}>
          <button
            type="button"
            onClick={() => openPdfPanel(fileUrl(a.id), a.name)}
            title={t("Im Seitenfenster öffnen", "Open in side panel")}
            aria-label={t(`„${a.name}“ im Seitenfenster öffnen`, `Open “${a.name}” in the side panel`)}
          >
            <FilePdf size={16} aria-hidden="true" />
            <span>{a.name}</span>
            <SidebarSimple size={14} aria-hidden="true" />
          </button>
          {canEdit && (
            <button
              type="button"
              className="icon-button"
              aria-label={t(`Anhang „${a.name}“ entfernen`, `Remove attachment “${a.name}”`)}
              title={t("Anhang entfernen (die Datei bleibt auf der Seite)", "Remove attachment (the file stays on the page)")}
              onClick={() => onDetach(a.id)}
            >
              <X size={13} />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

// Below every picture with a source: "Name.pdf, S. 3" – the PDF page it
// was taken from (the link opens the side panel there).
export function SheetSources({ items, size, fileUrl }: { items: InkItem[] | undefined; size: PageSize; fileUrl: (file: string) => string }) {
  const t = useT();
  const sourced = (items || []).flatMap((item) => (item.type === "image" && item.source ? [item] : []));
  if (!sourced.length) return null;
  const pct = (v: number, of: number) => `${(v / (of || 1)) * 100}%`;
  return (
    <div className="notebook-links ink-ui">
      {sourced.map((item) => {
        const { file, page, title } = item.source!;
        const caption = t(`${title}, S. ${page}`, `${title}, p. ${page}`);
        return (
          <a
            key={item.id}
            className="notebook-source-chip absolute z-6 inline-flex items-center gap-fixed-4 max-w-[60%] mt-fixed-4 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-8)] [line-height:1.5] whitespace-nowrap overflow-hidden text-ellipsis pointer-events-auto"
            href={clipHref(fileUrl(file), page)}
            data-pdf={title}
            style={{ left: pct(item.x, size.width), top: pct(item.y + item.h, size.height) }}
            title={t("Im Seitenfenster an dieser Seite öffnen", "Open in the side panel at this page")}
            draggable={false}
          >
            <FilePdf size={12} aria-hidden="true" />
            {caption}
          </a>
        );
      })}
    </div>
  );
}
