"use client";
import { renderFootnotes } from "./footnotes-shown";
import { applyTextDirections } from "./text-direction-shown";
import { captionLabel, type CaptionKind } from "./block-captions";
import { LOCALE_TAG, tr } from "./locale-tag";
import { labelMeetingCites } from "./meeting-core";
import { showImageViews } from "./image-view-dom";
import { describeTask } from "./task-status";

type FinishOptions = { links?: boolean; captionNumbers?: boolean };
// Stored document HTML as people read it outside the editor: the direction
// of right-to-left blocks, numbered footnotes with their list at the end,
// the time of each meeting citation chip (also on chips stored with a
// number), the name of each task's box and, when the page numbers them,
// numbered captions.
export function finishDocumentHtml(root: HTMLElement, options: FinishOptions = {}) {
  applyTextDirections(root);
  renderFootnotes(root, options);
  labelMeetingCites(root, tr("Quelle", "Source"));
  labelTasks(root);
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
  for (const table of root.querySelectorAll<HTMLTableElement>("table")) {
    if (table.parentElement?.classList.contains("tableWrapper") || table.closest(".public-embed")) continue;
    const wrapper = table.ownerDocument.createElement("div");
    wrapper.className = "tableWrapper";
    table.replaceWith(wrapper);
    wrapper.append(table);
  }
}
// The box of a task says what it says in the editor (describeTask()): the
// stored <label> around it is empty. A continued journal task is stored as
// closed and shows the state it kept. As an attribute, for the exports.
export function labelTasks(root: HTMLElement) {
  for (const item of root.querySelectorAll<HTMLElement>('li[data-type="taskItem"]')) {
    const box = item.querySelector<HTMLInputElement>(':scope > label > input[type="checkbox"]');
    if (!box) continue;
    const { checked, status, symbol, journalContinued, journalWas } = item.dataset;
    const attrs = { checked: checked === "true", status, symbol, journalContinued, journalWas };
    const told = describeTask(tr, attrs, item.querySelector(":scope > div")?.firstElementChild?.textContent, LOCALE_TAG);
    box.setAttribute("aria-label", told.name);
    if (told.continued) box.toggleAttribute("checked", told.ticked);
  }
}
// "Abbildung 1:" in front of the captions of images, tables and code
// blocks, counted per kind in document order (lib/block-captions.ts).
export function numberCaptions(root: HTMLElement) {
  const counts: Record<CaptionKind, number> = { figure: 0, table: 0, listing: 0 };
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
