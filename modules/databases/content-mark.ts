// The content mark of a table's title cell (#1096, "Inhaltshinweis
// anzeigen", view.contentMark): whether a record has content and what its
// tooltip says – from the record's preview, which the table already has
// (modules/databases/record-previews.ts), never from its document. Client-safe and pure.
import type { DocumentPreview } from "@/modules/document-model/document-preview";

// Characters of the preview in the tooltip.
export const CONTENT_TIP_MAX = 160;

// "" for a record without content (no mark); else the start of its text, or
// `fallback` for content without text (an image, a video).
export function recordContentTip(preview: Pick<DocumentPreview, "text" | "hasContent"> | undefined, fallback: string): string {
  if (!preview?.hasContent) return "";
  const text = preview.text.replace(/\s+/g, " ").trim();
  if (!text) return fallback;
  if (text.length <= CONTENT_TIP_MAX) return text;
  let cut = text.slice(0, CONTENT_TIP_MAX);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}
