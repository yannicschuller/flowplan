// Live embeds of pages and sections (#809, transclusion like Obsidian's
// ![[Note]] / ![[Note#Heading]]): the parts the server, the editor and the
// read-only views share (no server imports).
//
// Stored as <div data-page-embed="/#page=<id>" data-embed-block="<heading
// block id>" data-embed-heading="<heading text>" data-embed-v="1">: the
// address carries "#page=", so the embed counts as a link to its source
// (backlinks, the graph) and copies of pages, archives and templates point
// it at the copied page like every other link. Without a block and heading
// the whole page is embedded; the heading text is the fallback when the
// heading's block id is gone (and what imports and "![[…]]" know).
//
// The content is never stored in the host: it is read for whoever looks,
// with their own rights (GET /api/page-embed, modules/document-model/page-embed-server.ts),
// and shown read-only; editing happens at the source.

import { z } from "zod";

export const PAGE_EMBED_VERSION = 1;
// An embed inside an embed is shown; one level further only a link.
export const EMBED_MAX_DEPTH = 2;
// At most this many top-level blocks of the source are shown.
export const EMBED_MAX_BLOCKS = 300;
// The heading text kept with the embed.
export const EMBED_HEADING_MAX = 200;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BLOCK = /^[A-Za-z0-9_-]{1,64}$/;

const embedId = z.string().regex(ID);
const embedBlock = z.string().regex(BLOCK).catch("");
const embedHeading = z.string().catch("");
export const isEmbedPageId = (value: Parameters<typeof embedId.safeParse>[0]): value is string => embedId.safeParse(value).success;
export const embedAddress = (pageId: string) => `/#page=${pageId}`;
// The page an embed's address names ("/#page=<id>", also a bare id), or "".
export function embedPageId(value: string | null | undefined) {
  const text = String(value || "").trim();
  if (ID.test(text)) return text.toLowerCase();
  const m = /^\/?#page=([0-9a-f-]{36})$/i.exec(text);
  return m && ID.test(m[1]) ? m[1].toLowerCase() : "";
}
export const cleanEmbedBlock = (value: Parameters<typeof embedBlock.parse>[0]) => embedBlock.parse(value);
export const cleanEmbedHeading = (value: Parameters<typeof embedHeading.parse>[0]) =>
  embedHeading.parse(value).replace(/(?=\p{ASCII})\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, EMBED_HEADING_MAX);

// The stored attributes, cleaned (the sanitizer and the editor).
export type PageEmbedAttrs = { pageId: string; blockId: string; heading: string };
export function embedAttributes(attrs: PageEmbedAttrs) {
  const pageId = embedPageId(attrs.pageId);
  const blockId = cleanEmbedBlock(attrs.blockId);
  const heading = cleanEmbedHeading(attrs.heading);
  return {
    "data-page-embed": pageId ? embedAddress(pageId) : "",
    ...(!!blockId && { "data-embed-block": blockId }),
    ...(!!heading && { "data-embed-heading": heading }),
    "data-embed-v": String(PAGE_EMBED_VERSION),
  };
}
export function readEmbedElement(element: { getAttribute(name: string): string | null }): PageEmbedAttrs {
  return {
    pageId: embedPageId(element.getAttribute("data-page-embed")),
    blockId: cleanEmbedBlock(element.getAttribute("data-embed-block")),
    heading: cleanEmbedHeading(element.getAttribute("data-embed-heading")),
  };
}

// "![[Title]]", "![[Title#Heading]]" (also "![[Folder/Title#A#B|alias]]":
// the last part of the path and the last heading) on a line of its own.
// Block embeds (#^id) are not embeds of pages or sections.
const SYNTAX = /^!\[\[([^[\]\n|#^]+?)(?:#([^[\]\n|^]*))?(?:\|[^[\]\n]*)?\]\]$/;
export function parseEmbedSyntax(text: string): { title: string; heading: string } | null {
  const m = SYNTAX.exec(text.trim());
  if (!m) return null;
  const title = m[1].trim().replace(/\.md$/i, "").split("/").pop()!.trim();
  const heading = cleanEmbedHeading((m[2] || "").split("#").filter((part) => part.trim()).pop() || "");
  return title ? { title, heading } : null;
}
// The Obsidian syntax of an embed (the Markdown export): characters a
// note's name cannot hold become spaces.
const wikiPart = (text: string) => text.replace(/[[\]|#^\n]/g, " ").replace(/\s+/g, " ").trim();
export const embedSyntax = (title: string, heading: string) => `![[${wikiPart(title) || "Untitled"}${heading && wikiPart(heading) ? `#${wikiPart(heading)}` : ""}]]`;

// The page a typed or pasted "![[Title]]" names: a document of that title,
// exactly first, then without regard to case. Not the host page.
export function findEmbedPage<P extends { id: string; title: string; kind: string; deleted_at?: string | null; archived_at?: string | null }>(
  pages: readonly P[],
  title: string,
  host = "",
): P | null {
  const want = title.normalize("NFC").trim();
  const fits = (page: P) => page.kind === "document" && !page.deleted_at && !page.archived_at && page.id !== host;
  return (
    pages.find((page) => fits(page) && page.title.normalize("NFC").trim() === want) ||
    pages.find((page) => fits(page) && page.title.normalize("NFC").trim().toLowerCase() === want.toLowerCase()) ||
    null
  );
}

// What GET /api/page-embed answers.
export type EmbedState =
  // Shown: `html` is the page or the section.
  | "ok"
  // The page or section is there but empty.
  | "empty"
  // The reader may not read the page.
  | "denied"
  // No such page (or in the trash).
  | "missing"
  | "archived"
  // Behind a journal PIN, or in an end-to-end encrypted space.
  | "locked"
  | "encrypted"
  // Not a document (a database, whiteboard …): only a link.
  | "unsupported"
  // The heading of the section is gone.
  | "section-missing";
export type EmbedHeading = { id: string; text: string; level: number };
export type PageEmbedResult = {
  state: EmbedState;
  page?: { id: string; title: string; icon: string; kind: string };
  section?: EmbedHeading | null;
  html?: string;
  // More than EMBED_MAX_BLOCKS blocks: the rest is left out.
  truncated?: boolean;
  // The page's top-level headings (the settings' section choice).
  outline?: EmbedHeading[];
  updatedAt?: string | null;
};
