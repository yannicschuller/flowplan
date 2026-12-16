// The content of a live embed (#809, modules/document-model/page-embed.ts), always read here
// for the person looking – never stored in the host, never shared between
// readers. The source must be a document the reader may read: not in the
// trash, not archived, not behind a journal PIN they have not entered, not
// in an end-to-end encrypted space (the server cannot read it there). The
// whole page, or one section: a top-level heading (found by its block id,
// else by its text) up to the next heading of the same or a higher level.
// At most EMBED_MAX_BLOCKS top-level blocks are sent; the HTML goes through
// the read-only views' cleaning (modules/document-model/document-preview.ts).
import { z } from "zod";
import { parseDocument, DomUtils } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import { eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { memberRole, pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { documentPreview } from "./document-preview";
import {
  EMBED_MAX_BLOCKS,
  cleanEmbedBlock,
  cleanEmbedHeading,
  isEmbedPageId,
  type EmbedHeading,
  type PageEmbedResult,
} from "./page-embed";
import type { Identity, Page } from "@/modules/shared/types";
import { withLiveFileNames } from "./file-live-names-server";
import { readableFile } from "@/modules/files/file-access";

export const pageEmbedParams = z.object({
  source: z.uuid(),
  block: z.string().max(64).optional(),
  heading: z.string().max(400).optional(),
  outline: z.enum(["0", "1"]).optional(),
});

const HEADING = /^h([1-6])$/;
const isElement = (node: ChildNode): node is Element => node.type === "tag" || node.type === "script" || node.type === "style";
// Letters and digits only, lower case (as import anchors compare headings).
const norm = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const level = (node: ChildNode) => (isElement(node) ? Number(HEADING.exec(node.name)?.[1] || 0) : 0);
const headingOf = (node: Element): EmbedHeading => ({
  id: cleanEmbedBlock(node.attribs["data-block-id"]),
  text: cleanEmbedHeading(DomUtils.textContent(node)),
  level: level(node),
});

// The top-level headings of a document.
export function documentOutline(html: string): EmbedHeading[] {
  if (!html || !/<h[1-6]/i.test(html)) return [];
  return parseDocument(html, { decodeEntities: true })
    .children.filter((node): node is Element => level(node) > 0)
    .map(headingOf)
    .filter((h) => h.text || h.id);
}

// The part of a document an embed shows: everything, or the section under
// the heading with block id `block` (else the first with the text
// `heading`). null when the heading is not there.
export function embedSection(html: string, target: { block?: string; heading?: string } = {}) {
  const block = cleanEmbedBlock(target.block);
  const wanted = norm(cleanEmbedHeading(target.heading));
  const doc = parseDocument(html || "", { decodeEntities: true });
  const nodes = doc.children.filter((node) => isElement(node) || (node.type === "text" && DomUtils.textContent(node).trim()));
  let start = 0,
    end = nodes.length,
    section: EmbedHeading | null = null;
  if (block || wanted) {
    const byId = block ? nodes.findIndex((node) => isElement(node) && level(node) > 0 && node.attribs["data-block-id"] === block) : -1;
    const at = byId >= 0 ? byId : wanted ? nodes.findIndex((node) => level(node) > 0 && norm(DomUtils.textContent(node)) === wanted) : -1;
    if (at < 0) return null;
    const heading = nodes[at];
    if (!isElement(heading)) return null;
    const own = level(heading);
    start = at;
    end = at + 1;
    while (end < nodes.length && !(level(nodes[end]) > 0 && level(nodes[end]) <= own)) end++;
    section = headingOf(heading);
  }
  const picked = nodes.slice(start, end);
  const truncated = picked.length > EMBED_MAX_BLOCKS;
  const kept = truncated ? picked.slice(0, EMBED_MAX_BLOCKS) : picked;
  return { html: DomUtils.getOuterHTML(kept, { encodeEntities: "utf8" }), section, truncated, blocks: picked.length };
}

// The embedded page or section for `user`. `memo` keeps the answers of one
// request (an export reads the same source once).
export async function pageEmbed(
  user: Identity,
  sourceId: string,
  options: { block?: string; heading?: string; outline?: boolean } = {},
  memo?: Map<string, PageEmbedResult>,
): Promise<PageEmbedResult> {
  const key = `${sourceId}\u0000${options.block || ""}\u0000${options.heading || ""}\u0000${options.outline ? 1 : 0}`;
  const kept = memo?.get(key);
  if (kept) return kept;
  const result = await readEmbed(user, sourceId, options);
  memo?.set(key, result);
  return result;
}

async function readEmbed(user: Identity, sourceId: string, options: { block?: string; heading?: string; outline?: boolean }): Promise<PageEmbedResult> {
  if (!isEmbedPageId(sourceId)) return { state: "missing" };
  // Raw: the whole page row (SELECT *) is read as a Page for pageRole().
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", sourceId);
  if (!page || page.deleted_at) return { state: "missing" };
  // Whether the page exists is said only to members of its workspace.
  if (!(await pageRole(user, page))) return { state: (await memberRole(user, page.workspace_id)) ? "denied" : "missing" };
  const head = { id: page.id, title: page.title, icon: page.icon, kind: page.kind };
  if (page.archived_at) return { state: "archived", page: head };
  if (page.kind !== "document") return { state: "unsupported", page: head };
  if (await journalLocked(user, page)) return { state: "locked", page: head };
  if (await isEncryptedPage(page)) return { state: "encrypted", page: head };
  const html = (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1))[0]?.html || "";
  const outline = options.outline ? { outline: documentOutline(html) } : {};
  const part = embedSection(html, options);
  if (!part) return { state: "section-missing", page: head, section: { id: cleanEmbedBlock(options.block), text: cleanEmbedHeading(options.heading), level: 0 }, ...outline, updatedAt: page.updated_at };
  // Blocks that name a renamed file show its current name (#1143), for
  // the files this person may read.
  const live = await withLiveFileNames(part.html, {
    workspaceId: page.workspace_id,
    readable: async (fileId) => {
      await readableFile(user, fileId);
      return true;
    },
  });
  const shown = live.trim() ? documentPreview(live).html : "";
  return {
    state: shown.trim() ? "ok" : "empty",
    page: head,
    section: part.section,
    html: shown,
    truncated: part.truncated,
    ...outline,
    updatedAt: page.updated_at,
  };
}
