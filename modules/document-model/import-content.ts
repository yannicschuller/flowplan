// The records' content from a CSV or Excel column (#1096): rows.import
// `contents` (modules/api/api.ts) makes the text of the column the record's
// document, as the other importers write a record's content (HTML into
// rows.content and row_documents, modules/import-export/importers/write.ts).
//
// - Markdown (a heading, a list, a quote, a code fence, a table, bold text,
//   a link …) is converted like an imported Markdown file
//   (modules/document-model/markdown-import.ts); links and images only to web addresses.
// - Any other text: one paragraph per line, blank lines left out.
// - Empty or only spaces: no content.
import { cleanHtml, escaped } from "./document-server";
import { markdownToHtml } from "./markdown-import";

const MARKDOWN = [
  /^\s{0,3}#{1,6}\s+\S/m, // heading
  /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+\S/m, // list item
  /^\s{0,3}>\s?\S/m, // quote
  /^\s{0,3}(?:```|~~~)/m, // code fence
  /^\s*\|?\s*:?-{3,}:?\s*\|/m, // table separator
  /\*\*[^*\n]+\*\*|__[^_\n]+__/, // bold
  /\[[^\]\n]+\]\([^)\s]+\)/, // link or image
  /`[^`\n]+`/, // inline code
];
export function looksLikeMarkdown(text: string) {
  return MARKDOWN.some((pattern) => pattern.test(text));
}

const web = (href: string) => (/^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : null);

// The editor HTML of a column's text, "" for none.
export function importContentHtml(text: string): string {
  const value = text.replace(/\r\n?/g, "\n");
  if (!value.trim()) return "";
  if (looksLikeMarkdown(value)) return markdownToHtml(value, (href, kind) => (kind === "image" ? (/^https?:/i.test(href.trim()) ? href.trim() : null) : web(href)));
  return cleanHtml(
    value
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => `<p>${escaped(line)}</p>`)
      .join(""),
  );
}
