"use client";
// The PDF block in the editor: a card with the first page and the file name,
// or at full width (#1000, the default for new blocks) its pages with
// paging, or all of them one below the other (#2001); a click opens the
// viewer. File cards at full width carry
// data-display="full" and take the content's width (CSS). A 3D file (#384) gets a card that opens the 3D
// viewer (components/model-viewer.tsx); three.js loads only then. A DXF or
// DWG drawing gets the same card for the drawing viewer. Video,
// audio and embeds keep their normal output; click-to-load embeds (#1095)
// show their card (components/consent-embed.tsx).
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { DOMSerializer } from "@tiptap/pm/model";
import type { Node as TiptapNode } from "@tiptap/core";
import { Blueprint, Cube, FileHtml, FilePdf } from "@phosphor-icons/react";
import { PdfInline, PdfThumbnail, openPdf } from "./pdf-viewer";
import { fileBlockDisplay } from "@/lib/file-blocks";
import { openModel } from "./model-viewer";
import { openHtml } from "./html-viewer";
import { SheetCard } from "./sheet-card";
import { OfficeCard } from "./office-card";
import { MODEL_FORMAT_LABELS, isDrawingFormat, modelFormatOf } from "@/lib/model-formats";
import { useT } from "./i18n";
import { ClipPlayer } from "./clip-player";
import { ConsentEmbedView } from "./consent-embed";
import { nextcloudEmbedView, type NextcloudContext } from "./nextcloud-embed-lazy";
import { embedProvider } from "@/lib/embed-providers";
import { useLiveFileName } from "./file-live-names";

function PdfCard({ node, selected }: NodeViewProps) {
  const t = useT();
  const { src, title: stored, width } = node.attrs as { src: string; title: string; width: number };
  // The file's current name unless the block has a label of its own (#1143).
  const title = useLiveFileName(src, stored);
  const display = fileBlockDisplay(node.attrs.display, "pdf");
  return (
    <NodeViewWrapper
      className={`pdf-block${selected ? " is-selected" : ""}`}
      data-pdf={src}
      data-title={stored}
      data-display={display}
      style={width && width !== 100 ? { width: `${width}%` } : undefined}
      contentEditable={false}
    >
      {display !== "compact" ? (
        // At full width (#1000): the pages in the document, one at a time or
        // all of them (#2001).
        <PdfInline key={display} src={src} title={title} pages={display === "pages"} />
      ) : (
      <button
        type="button"
        className="pdf-card"
        onClick={() => openPdf(src, title || "PDF")}
        aria-label={t(`PDF „${title || "PDF"}“ öffnen`, `Open PDF “${title || "PDF"}”`)}
      >
        <PdfThumbnail src={src} width={260} />
        <span className="pdf-card-name">
          <FilePdf size={16} /> {title || "PDF"}
        </span>
      </button>
      )}
    </NodeViewWrapper>
  );
}

function ModelCard({ node, selected }: NodeViewProps) {
  const t = useT();
  // A card of its own size: no width (and no style attribute).
  const { src, title } = node.attrs as { src: string; title: string };
  const name = useLiveFileName(src, title) || "3D";
  const format = modelFormatOf(name);
  const drawing = isDrawingFormat(format);
  return (
    <NodeViewWrapper
      className={`model-block${selected ? " is-selected" : ""}`}
      data-display={fileBlockDisplay(node.attrs.display)}
      data-model={src}
      data-title={title}
      contentEditable={false}
    >
      <button
        type="button"
        className="model-card"
        onClick={() => openModel(src, name)}
        aria-label={drawing ? t(`Zeichnung „${name}“ öffnen`, `Open drawing “${name}”`) : t(`3D-Modell „${name}“ öffnen`, `Open 3D model “${name}”`)}
      >
        <span className="model-card-icon" aria-hidden>
          {drawing ? <Blueprint size={30} weight="duotone" /> : <Cube size={30} weight="duotone" />}
        </span>
        <span className="model-card-text">
          <span className="model-card-name">{name}</span>{" "}
          <small>
            {format ? `${MODEL_FORMAT_LABELS[format]} · ` : ""}
            {drawing ? t("Im Zeichnungs-Viewer öffnen", "Open in drawing viewer") : t("Im 3D-Viewer öffnen", "Open in 3D viewer")}
          </small>
        </span>
      </button>
    </NodeViewWrapper>
  );
}

function HtmlCard({ node, selected }: NodeViewProps) {
  const t = useT();
  const { src, title } = node.attrs as { src: string; title: string };
  const name = useLiveFileName(src, title) || "HTML";
  return (
    <NodeViewWrapper className={`html-block${selected ? " is-selected" : ""}`} data-display={fileBlockDisplay(node.attrs.display)} data-html-file="true" data-title={title} contentEditable={false}>
      <button type="button" className="model-card html-card" onClick={() => openHtml(src, name)}>
        <span className="model-card-icon" aria-hidden>
          <FileHtml size={30} weight="duotone" />
        </span>
        <span className="model-card-text">
          <span className="model-card-name">{name}</span>{" "}
          <small>HTML · {t("Vorschau öffnen", "Open preview")}</small>
        </span>
      </button>
    </NodeViewWrapper>
  );
}

// A video clip (lib/clips.ts): the player with speeds and its transcript.
function ClipBlock({ node, selected }: NodeViewProps) {
  const { src, title: stored } = node.attrs as { src: string; title: string };
  const title = useLiveFileName(src, stored);
  return (
    <NodeViewWrapper className={`clip-block${selected ? " is-selected" : ""}`} data-clip="true" contentEditable={false}>
      <ClipPlayer src={src} name={title} />
    </NodeViewWrapper>
  );
}

// `nextcloud`: the page (and record) the editor shows, for Nextcloud embeds
// (#1274, components/nextcloud-embed.tsx).
export function withPdfView<T extends TiptapNode>(media: T, nextcloud: NextcloudContext = {}): T {
  return media.extend({
    addNodeView() {
      const pdf = ReactNodeViewRenderer(PdfCard);
      const model = ReactNodeViewRenderer(ModelCard);
      const html = ReactNodeViewRenderer(HtmlCard);
      const sheet = ReactNodeViewRenderer(SheetCard);
      const office = ReactNodeViewRenderer(OfficeCard);
      const clip = ReactNodeViewRenderer(ClipBlock);
      const consent = ReactNodeViewRenderer(ConsentEmbedView);
      const cloud = ReactNodeViewRenderer(nextcloudEmbedView(nextcloud));
      return (props) => {
        if (props.node.attrs.kind === "pdf") return pdf(props);
        if (props.node.attrs.kind === "model") return model(props);
        if (props.node.attrs.kind === "html") return html(props);
        if (props.node.attrs.kind === "sheet") return sheet(props);
        if (props.node.attrs.kind === "office") return office(props);
        // Click-to-load embeds (#1095, components/consent-embed.tsx).
        if (props.node.attrs.kind === "embed" && embedProvider(String(props.node.attrs.src || ""))?.consent) return consent(props);
        // Nextcloud embeds (#1274, components/nextcloud-embed.tsx).
        if (props.node.attrs.kind === "nextcloud") return cloud(props);
        if (props.node.attrs.kind === "clip" && /^\/api\/files\/[a-f0-9-]+$/.test(String(props.node.attrs.src))) return clip(props);
        // Everything else exactly as the schema renders it.
        const spec = props.node.type.spec.toDOM!(props.node);
        const { dom } = DOMSerializer.renderSpec(document, spec);
        return { dom };
      };
    },
  }) as T;
}
