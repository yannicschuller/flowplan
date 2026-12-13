// The block an uploaded file becomes in a document – a picture, a PDF
// (its pages at full width, #1000), a card for 3D/CAD files, HTML files, spreadsheets and
// Office files, a player for video and audio, else a link with the file's
// name. Shared by the editor (a file dropped or pasted into a document,
// modules/screens/ui/editor.tsx) and the server (a page made from a file,
// modules/databases/file-pages.ts, #569), so both give the same block. Pure: nothing here
// reads a file.
import { isModelName } from "@/modules/files/model-formats";
import { isHtmlName } from "@/modules/files/html-files";
import { isSheetName } from "@/modules/files/sheet-files";
import { isOfficeName } from "@/modules/files/office-files";

type FileBlockAttrs = { src?: unknown; kind?: unknown; title?: unknown; display?: unknown; alt?: unknown };

export type FileBlock = {
  type: string;
  attrs?: FileBlockAttrs;
  content?: FileBlock[];
  marks?: { type: string; attrs?: { href?: unknown } }[];
  text?: string;
};

// The cards open viewers that read the stored file (/api/files/<id>/…).
const STORED = /^\/api\/files\/[a-f0-9-]+$/;

// File blocks at the content's width (#1000): the kinds shown as a card
// can be "full" (the whole width; a PDF as an inline viewer with its
// pages) or "compact" (the small card). Blocks stored before carry no
// display and stay compact; new ones (fileBlock) start at full width.
export const FILE_CARD_KINDS = ["pdf", "model", "html", "sheet", "office"] as const;
export type FileBlockDisplay = "full" | "compact";
export const isFileCardKind = (kind: FileBlockAttrs["kind"]) => FILE_CARD_KINDS.some((entry) => entry === kind);
export const fileBlockDisplay = (value: FileBlockAttrs["display"]): FileBlockDisplay => (value === "full" ? "full" : "compact");

export function fileBlock(file: { url: string; name: string; type: string; alt?: string }): FileBlock {
  const { url, name } = file;
  const type = (file.type || "").toLowerCase();
  const media = (kind: string) => ({ type: "media", attrs: { src: url, kind, title: name, ...(isFileCardKind(kind) && { display: "full" }) } });
  if (type.startsWith("image/")) return { type: "image", attrs: { src: url, alt: file.alt ?? name } };
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return media("pdf");
  // A 3D or CAD file (#384): a card that opens the 3D viewer.
  if (isModelName(name) && STORED.test(url)) return media("model");
  // An HTML file (#398): a card that opens the sandboxed preview.
  if (isHtmlName(name) && STORED.test(url)) return media("html");
  // A spreadsheet (#402): a card that opens the table viewer (.xls: the download).
  if (isSheetName(name) && STORED.test(url)) return media("sheet");
  // A presentation or text document (#562): a card that opens the content
  // preview (.ppt, .doc: the download).
  if (isOfficeName(name) && STORED.test(url)) return media("office");
  if (type.startsWith("video/") || type.startsWith("audio/")) return media(type.startsWith("video/") ? "video" : "audio");
  return { type: "paragraph", content: [{ type: "text", text: name, marks: [{ type: "link", attrs: { href: url } }] }] };
}

// The title of a page made from a file: its name without the extension
// ("Quarterly report.pdf" → "Quarterly report"), as captures and imports
// name their pages; a name that is only an extension stays as it is.
export function filePageTitle(name: string) {
  const clean = name.trim();
  const bare = clean.replace(/\.[a-z0-9]{1,8}$/i, "").trim();
  const title = bare || clean;
  // Cut at 300 without halving an emoji or ending with a space.
  return (title.length > 300 ? title.slice(0, /[\ud800-\udbff]/.test(title[299]) ? 299 : 300) : title).trimEnd();
}
