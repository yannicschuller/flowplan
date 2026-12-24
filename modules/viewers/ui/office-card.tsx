"use client";
// A presentation or text document in a document (#562): the card of the
// 3D, HTML and spreadsheet files (modules/documents/ui/pdf-node.tsx) with a slide or
// page icon. A .pptx, .odp, .docx or .odt opens the read-only content
// preview (modules/viewers/ui/office-viewer.tsx); an old .ppt or .doc is only
// downloaded, which the card says.
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { FileDoc, FilePpt } from "@phosphor-icons/react";
import { isPresentationKind, officeKindOf } from "@/modules/files/office-files";
import { openOffice } from "./office-viewer";
import { useT } from "@/modules/i18n/ui/i18n";
import { OfficeEditLink } from "@/modules/files/ui/office-edit-link";
import { fileBlockDisplay } from "@/modules/files/file-blocks";
import { useLiveFileName } from "@/modules/files/ui/file-live-names";

export function OfficeCard({ node, selected }: NodeViewProps) {
  const t = useT();
  const { src, title } = node.attrs;
  // The file's current name unless the block has a label of its own (#1143).
  const name = useLiveFileName(src, title) || "Office";
  const kind = officeKindOf(name);
  const slides = isPresentationKind(kind);
  const icon = (
    <span className="model-card-icon display-grid shrink-0 place-items-center w-fixed-48 h-fixed-48 rounded-[theme(--spacing-fixed-10)] [background:var(--blue-light)] text-primary" aria-hidden>
      {slides ? <FilePpt size={30} weight="duotone" /> : <FileDoc size={30} weight="duotone" />}
    </span>
  );
  return (
    <NodeViewWrapper className={`office-block${selected ? " is-selected" : ""}`} data-display={fileBlockDisplay(node.attrs.display)} data-office-file="true" data-title={title} contentEditable={false}>
      {kind === "ppt" || kind === "doc" ? (
        <a className="model-card office-card" href={src} download={name} aria-label={t(`„${name}“ herunterladen`, `Download “${name}”`)}>
          {icon}
          <span className="model-card-text flex flex-col gap-fixed-2 min-w-[0]">
            <span className="model-card-name [font-size:var(--text-base)] [font-weight:550] wrap-anywhere">{name}</span>
            <small>
              {kind === "ppt" ? "PowerPoint 97–2003" : "Word 97–2003"} · {t("nur Download", "download only")}
            </small>
          </span>
        </a>
      ) : (
        <button type="button" className="model-card office-card" onClick={() => openOffice(src, name)} aria-label={t(`Vorschau von „${name}“ öffnen`, `Open preview of “${name}”`)}>
          {icon}
          <span className="model-card-text flex flex-col gap-fixed-2 min-w-[0]">
            <span className="model-card-name [font-size:var(--text-base)] [font-weight:550] wrap-anywhere">{name}</span>
            <small>
              {slides ? t("Präsentation", "Presentation") : t("Textdokument", "Text document")} · {t("Vorschau öffnen", "Open preview")}
            </small>
          </span>
        </button>
      )}
      {/* Without a preview of its own the office server at least shows it (#1664). */}
      <OfficeEditLink src={src} name={name} className="file-preview-button office-card-edit" view={kind === "ppt" || kind === "doc"} />
    </NodeViewWrapper>
  );
}
