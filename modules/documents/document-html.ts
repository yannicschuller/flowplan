"use client";
import { renderFootnotes } from "../document-model/footnotes";
import { applyTextDirections } from "../document-model/text-direction";
import { captionLabel, type CaptionKind } from "../document-model/block-captions";
import { tr } from "@/modules/i18n/locale-tag";
import { labelMeetingCites } from "@/modules/shared/meeting-cites";
import { showImageViews } from "@/modules/files/image-view-dom";

type FinishOptions = { links?: boolean; captionNumbers?: boolean };
// Stored document HTML as people read it outside the editor: the direction
// of right-to-left blocks, numbered footnotes with their list at the end,
// the time of each meeting citation chip (also on chips stored with a
// number) and, when the page numbers them, numbered captions.
export function finishDocumentHtml(root: HTMLElement, options: FinishOptions = {}) {
  applyTextDirections(root);
  renderFootnotes(root, options);
  labelMeetingCites(root, tr("Quelle", "Source"));
  if (options.captionNumbers) numberCaptions(root);
  // Cropped or turned pictures (#804).
  showImageViews(root);
}
// Wide tables scroll sideways in a box of their own, as in the editor
// (Tiptap's .tableWrapper, app/globals.css), instead of pushing the whole
// read-only page wider than the screen (#256). Linked databases on public
// pages (.public-embed) scroll in their own frame. Again on the same DOM
// changes nothing.
export function wrapTables(root: HTMLElement) {
  for (const table of root.querySelectorAll("table")) {
    if (table.parentElement?.classList.contains("tableWrapper") || table.closest(".public-embed")) continue;
    const wrapper = table.ownerDocument.createElement("div");
    wrapper.className = "tableWrapper";
    table.replaceWith(wrapper);
    wrapper.append(table);
  }
}
// "Abbildung 1:" in front of the captions of images, tables and code
// blocks, counted per kind in document order (modules/document-model/block-captions.ts).
export function numberCaptions(root: HTMLElement) {
  const counts = { figure: 0, table: 0, listing: 0 } satisfies Record<CaptionKind, number>;
  for (const caption of root.querySelectorAll<HTMLElement>("figure.block-figure > figcaption, table > caption")) {
    if (!caption.textContent?.trim()) continue;
    const kind: CaptionKind =
      caption.tagName === "CAPTION" ? "table" : caption.parentElement?.firstElementChild?.tagName === "PRE" ? "listing" : "figure";
    counts[kind]++;
    if (caption.firstElementChild?.classList.contains("caption-label")) continue;
    const label = document.createElement("span");
    label.className = "caption-label";
    label.textContent = `${captionLabel(kind, counts[kind], tr)}:`;
    caption.prepend(label, " ");
  }
}
// The same for a file of its own (HTML export).
export function exportDocumentHtml(html: string, options: { captionNumbers?: boolean } = {}) {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  finishDocumentHtml(holder, { links: true, ...options });
  return holder.innerHTML;
}
