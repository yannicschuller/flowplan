// Footnotes in text shown without the editor (lib/footnotes.ts is the
// editor's side and brings it along).
import { tr } from "./locale-tag";
import { reveal } from "./motion";
import { notePlain, renderNote } from "./footnote-format";

export const MAX_FOOTNOTE = 4000;
export const footnoteText = (value: unknown) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_FOOTNOTE);

// Shows a note: scrolls to it and lets it light up briefly (the generic
// jump highlight of lib/motion.ts: an overlay, nothing in the editor DOM).
export function flash(element: Element | null | undefined) {
  if (!(element instanceof HTMLElement)) return;
  reveal(element);
}

// Web addresses in a note (exports that split text by them).
export const URL_PATTERN = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g;

// Read-only HTML (shared pages, templates, exports): numbers the markers and
// lists the notes at the end, with the same jumps as in the editor. With
// `links` (a file of its own, without the app's styles and scripts) the
// numbers are text and the jumps plain anchors.
export function renderFootnotes(root: HTMLElement, { links = false } = {}) {
  root.querySelector(":scope > section.footnotes")?.remove();
  const markers = Array.from(root.querySelectorAll<HTMLElement>("sup[data-footnote]"));
  if (!markers.length) return;
  const doc = root.ownerDocument;
  const section = doc.createElement("section");
  section.className = "footnotes";
  section.setAttribute("aria-label", tr("Fußnoten", "Footnotes"));
  const title = doc.createElement("p");
  title.className = "footnotes-title";
  title.textContent = tr("Fußnoten", "Footnotes");
  const list = doc.createElement("ol");
  markers.forEach((marker, index) => {
    const number = String(index + 1);
    if (links) {
      const item = doc.createElement("li");
      item.id = `fn-${number}`;
      renderNote(item, footnoteText(marker.getAttribute("data-footnote")));
      const back = doc.createElement("a");
      back.href = `#fnref-${number}`;
      back.textContent = "↩";
      back.setAttribute("aria-label", tr(`Zurück zu Fußnote ${number}`, `Back to footnote ${number}`));
      item.append(" ", back);
      list.append(item);
      const anchor = doc.createElement("a");
      anchor.href = `#fn-${number}`;
      anchor.id = `fnref-${number}`;
      anchor.textContent = number;
      marker.replaceChildren(anchor);
      return;
    }
    marker.dataset.footnoteNumber = number;
    marker.setAttribute("role", "doc-noteref");
    marker.setAttribute("aria-label", tr(`Fußnote ${number}`, `Footnote ${number}`));
    marker.title = notePlain(marker.getAttribute("data-footnote") || "");
    marker.tabIndex = 0;
    const item = doc.createElement("li");
    item.dataset.footnoteNumber = number;
    const text = doc.createElement("span");
    text.className = "footnote-text";
    renderNote(text, footnoteText(marker.getAttribute("data-footnote")));
    const back = doc.createElement("button");
    back.type = "button";
    back.className = "footnote-back";
    back.textContent = "↩";
    back.title = tr("Zurück zur Textstelle", "Back to the reference");
    back.setAttribute("aria-label", tr(`Zurück zu Fußnote ${number}`, `Back to footnote ${number}`));
    back.addEventListener("click", () => flash(marker));
    const show = (event: Event) => {
      event.preventDefault();
      flash(item);
    };
    marker.addEventListener("click", show);
    marker.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") show(event);
    });
    item.append(text, " ", back);
    list.append(item);
  });
  section.append(title, list);
  root.append(section);
}

// The notes of stored HTML, for the search index (without their marks).
export function footnoteTexts(html: string) {
  const notes: string[] = [];
  for (const match of html.matchAll(/<sup\b[^>]*\bdata-footnote="([^"]*)"/g))
    notes.push(
      match[1]
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&"),
    );
  return notes.map(notePlain).filter(Boolean);
}
