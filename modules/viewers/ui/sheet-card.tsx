"use client";
// A spreadsheet in a document (#402): the card of the 3D and HTML files
// (modules/documents/ui/pdf-node.tsx) with a table icon. A .csv, .xlsx or .numbers
// (#790) opens the read-only viewer (modules/viewers/ui/sheet-viewer.tsx); an old
// .xls is only downloaded, which the card says.
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { FileCsv, FileXls } from "@phosphor-icons/react";
import { sheetKindOf } from "@/modules/files/sheet-files";
import { openSheet } from "./sheet-viewer";
import { useT } from "@/modules/i18n/ui/i18n";
import { OfficeEditLink } from "@/modules/files/ui/office-edit-link";
import { fileBlockDisplay } from "@/modules/files/file-blocks";
import { useLiveFileName } from "@/modules/files/ui/file-live-names";

export function SheetCard({ node, selected }: NodeViewProps) {
  const t = useT();
  const { src, title } = node.attrs;
  // The file's current name unless the block has a label of its own (#1143).
  const name = useLiveFileName(src, title) || "CSV";
  const kind = sheetKindOf(name);
  const icon = (
    <span className="model-card-icon display-grid shrink-0 place-items-center w-fixed-48 h-fixed-48 rounded-[theme(--spacing-fixed-10)] [background:var(--blue-light)] text-primary" aria-hidden>
      {kind === "csv" ? <FileCsv size={30} weight="duotone" /> : <FileXls size={30} weight="duotone" />}
    </span>
  );
  return (
    <NodeViewWrapper className={`sheet-block${selected ? " is-selected" : ""}`} data-display={fileBlockDisplay(node.attrs.display)} data-sheet-file="true" data-title={title} contentEditable={false}>
      {kind === "xls" ? (
        <a className="model-card sheet-card" href={src} download={name} aria-label={t(`„${name}“ herunterladen`, `Download “${name}”`)}>
          {icon}
          <span className="model-card-text flex flex-col gap-fixed-2 min-w-[0]">
            <span className="model-card-name [font-size:var(--text-base)] [font-weight:550] wrap-anywhere">{name}</span>
            <small>Excel 97–2003 · {t("nur Download", "download only")}</small>
          </span>
        </a>
      ) : (
        <button type="button" className="model-card sheet-card" onClick={() => openSheet(src, name)} aria-label={t(`Vorschau von „${name}“ öffnen`, `Open preview of “${name}”`)}>
          {icon}
          <span className="model-card-text flex flex-col gap-fixed-2 min-w-[0]">
            <span className="model-card-name [font-size:var(--text-base)] [font-weight:550] wrap-anywhere">{name}</span>
            <small>
              {t("Tabelle", "Spreadsheet")} · {t("Vorschau öffnen", "Open preview")}
            </small>
          </span>
        </button>
      )}
      {/* Without a preview of its own the office server at least shows it (#1664). */}
      <OfficeEditLink src={src} name={name} className="file-preview-button office-card-edit" view={kind === "xls"} />
    </NodeViewWrapper>
  );
}
