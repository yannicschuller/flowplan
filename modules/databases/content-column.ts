// The "Inhalt"/"Content" column of a database's CSV export (#1096,
// "Inhalt der Einträge als Spalte", modules/api/row-window.ts): each record's
// content as Markdown – the conversion of the Markdown export
// (modules/document-model/markdown.ts htmlToMarkdown) – bounded per cell, so a spreadsheet
// can still open it (Excel holds 32,767 characters in a cell). The import
// reads the column back into the records' content (modules/databases/import-mapping.ts).
import { appUrl } from "@/modules/platform/app-url";
import { documentPreview } from "@/modules/document-model/document-preview";
import { htmlToMarkdown, type MarkdownContext } from "@/modules/document-model/markdown";

export const CONTENT_CELL_MAX = 32_000;

// Links to the web stay; Flowplan's own addresses ("/api/files/…",
// "/#page=…") get the instance's address, so they work from a spreadsheet.
const links = (): MarkdownContext => ({
  url: (raw) => {
    const url = raw.trim();
    if (/^(https?:|mailto:)/i.test(url)) return url;
    return url.startsWith("/") && !url.startsWith("//") ? `${appUrl().replace(/\/$/, "")}${url}` : null;
  },
  linked: () => null,
});

// `source`: the record document's HTML, or the legacy plain text of a
// record. `note`: what ends a cut cell, e.g. "[… gekürzt]".
export function contentMarkdown(source: string, note: string): string {
  if (!source.trim()) return "";
  let markdown: string;
  if (!source.trimStart().startsWith("<")) markdown = source;
  else
    try {
      markdown = htmlToMarkdown(source, links());
    } catch {
      // A document the Markdown export cannot write (e.g. a table too
      // large): its text, as the previews show it.
      markdown = documentPreview(source).text;
    }
  markdown = markdown.trim();
  if (markdown.length <= CONTENT_CELL_MAX) return markdown;
  // Cut at a line or word where there is one near the end, never inside a
  // surrogate pair.
  let cut = markdown.slice(0, CONTENT_CELL_MAX - note.length - 2);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  const space = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
  if (space > cut.length - 200) cut = cut.slice(0, space);
  return `${cut.trimEnd()}\n\n${note}`;
}
