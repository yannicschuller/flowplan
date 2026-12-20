// Block links on the server (#88, modules/document-model/block-ids.ts): the preview of a
// pasted link ("Page › start of the block"), ids for blocks of older
// documents, the search of the "@" dialog over headings and blocks, and
// the block ids other texts link to (kept by the Markdown export).
// Everything answers only with what the person may read; end-to-end
// encrypted pages have no text on the server, so they have no preview.
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import * as Y from "yjs";
import { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { updateYFragment, yDocToProsemirrorJSON } from "y-prosemirror";
import { eq } from "drizzle-orm";
import { all, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage, PLAINTEXT_REFUSED } from "@/modules/auth/e2ee-server";
import { requireRow } from "@/modules/record-access/require-row";
import { cellText } from "@/modules/shared/cell-text";
import { cleanHtml, htmlState, stateHtml, htmlJson } from "../document-model/document-server";
import { rewriteSchema } from "@/modules/document-model/document-rewrite";
import { documentChanged, publishDocumentUpdate } from "@/modules/document-model/document-live";
import { documentKey } from "@/modules/shared/live-key";
import { searchWorkspace } from "@/modules/platform/search-port";
import { blockText, findBlock, linkableBlocks, newBlockId, validBlockId } from "../document-model/block-ids";
import type { Identity, Page } from "@/modules/shared/types";
import { z } from "zod";

const htmlDoc = (html: string) => PMNode.fromJSON(rewriteSchema(), htmlJson(cleanHtml(html || "<p></p>")));

// The document a block link points to, if this person may read it.
async function readableDocument(user: Identity, pageId: string, rowId?: string | null) {
  if (rowId) {
    const { page, row } = await requireRow(user, pageId, rowId);
    const fields = storedFieldsSchema.parse(JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]?.fields || "[]"));
    const stored = z.string().safeParse(row.cells);
    const cells = stored.success ? JSON.parse(stored.data) : row.cells;
    const html =
      (await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, row.id)).limit(1))[0]?.html ??
      (String(row.content || "").startsWith("<") ? String(row.content) : "");
    return { page, title: cellText(cells?.[fields[0]?.id || "title"]) || "", html };
  }
  const page = await requirePage(user, pageId);
  const html =
    page.kind === "document" && !(await journalLocked(user, page))
      ? (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1))[0]?.html || ""
      : "";
  return { page, title: page.title, html };
}

// For a pasted block link: the page's (record's) title and the start of the
// block's text. `found` is false for a block that is gone.
export async function blockPreview(user: Identity, pageId: string, blockId: string, rowId?: string | null) {
  if (!validBlockId(blockId)) throw new HttpError(400, "Ungültiger Blocklink.");
  const { page, title, html } = await readableDocument(user, pageId, rowId);
  const base = { pageId: page.id, ...(!!rowId && { rowId }), workspaceId: page.workspace_id, blockId };
  // Encrypted: neither title nor text exist in plain text here.
  if (await isEncryptedPage(page)) return { ...base, title: "", text: "", found: false, encrypted: true };
  const block = html ? findBlock(htmlDoc(html), blockId) : null;
  return { ...base, title, text: block ? blockText(block.node) : "", found: !!block, encrypted: false };
}

// The id of a block of a stored document, for a link to it; the block is
// the `index`-th linkable block, or the one with that text. A block that
// has one already: its id, for everyone who may read the page. One that has
// none (an older document): every linkable block without an id gets one,
// without counting as an edit (no new "changed" time) – but that changes
// the stored document, so only for people who may edit the page (an editor
// reading it, a locked page, or a page linked from another one through the
// "@" dialog). Readers, guests and read-only API tokens get a refusal and
// the document stays as it is.
export const BLOCK_ID_READ_ONLY = "Dieser Block hat noch keinen Link. Ihn erstellen kann nur, wer die Seite bearbeiten darf.";
export async function ensureBlockIds(user: Identity, pageId: string, rowId: string | null, index: number, text: string) {
  const { page } = await readableDocument(user, pageId, rowId);
  if (await isEncryptedPage(page)) throw new HttpError(400, PLAINTEXT_REFUSED);
  if (!rowId && page.kind !== "document") throw new HttpError(400, "Kein Dokument.");
  if (!rowId && await journalLocked(user, page)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
  const [stored] = (rowId
    ? await orm
        .select({ state: rowDocumentsTable.state, html: rowDocumentsTable.html, generation: rowDocumentsTable.generation })
        .from(rowDocumentsTable)
        .where(eq(rowDocumentsTable.row_id, rowId))
        .limit(1)
    : await orm
        .select({ state: documentsTable.state, html: documentsTable.html, generation: documentsTable.generation })
        .from(documentsTable)
        .where(eq(documentsTable.page_id, page.id))
        .limit(1));
  if (!stored?.generation) throw new HttpError(404, "Dokument nicht gefunden.");
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, stored.state || htmlState(stored.html ?? ""));
    const before = Y.encodeStateVector(ydoc);
    const doc = PMNode.fromJSON(rewriteSchema(), yDocToProsemirrorJSON(ydoc, "default"));
    const blocks = linkableBlocks(doc);
    const wanted = text.replace(/\s+/g, " ").trim();
    const matches = (b: (typeof blocks)[number]) => !wanted || blockText(b.node, 200) === wanted;
    const target = blocks[index] && matches(blocks[index]) ? blocks[index] : blocks.find(matches);
    if (!target) throw new HttpError(404, "Block nicht gefunden.");
    const existing = validBlockId(target.node.attrs.blockId);
    if (existing) return { blockId: existing };
    // Writing the ids: the rights of a document edit (the record's
    // document follows its database's rights, as in requireRow).
    const role = await pageRole(user, page);
    if (role !== "editor" && role !== "owner") throw new HttpError(403, BLOCK_ID_READ_ONLY);
    await requirePage(user, page.id, true);
    const taken = new Set(blocks.map((b) => b.node.attrs.blockId).filter(Boolean));
    const tr = new Transform(doc);
    let blockId = "";
    for (const block of blocks) {
      if (validBlockId(block.node.attrs.blockId)) continue;
      let id = newBlockId();
      while (taken.has(id)) id = newBlockId();
      taken.add(id);
      if (block === target) blockId = id;
      tr.setNodeAttribute(block.pos, "blockId", id);
    }
    ydoc.transact(() => updateYFragment(ydoc, ydoc.getXmlFragment("default"), tr.doc, { mapping: new Map(), isOMark: new Map() }));
    const state = Y.encodeStateAsUpdate(ydoc);
    const html = stateHtml(ydoc);
    if (rowId) {
      await orm.update(rowDocumentsTable).set({ state, html }).where(eq(rowDocumentsTable.row_id, rowId));
      await orm.update(rowsTable).set({ content: html }).where(eq(rowsTable.id, rowId));
    } else await orm.update(documentsTable).set({ state, html }).where(eq(documentsTable.page_id, page.id));
    const update = Buffer.from(Y.encodeStateAsUpdate(ydoc, before)).toString("base64");
    const key = documentKey(page.id, rowId, stored.generation);
    return {
      blockId,
      // After the transaction: open editors merge the ids.
      publish: () => {
        publishDocumentUpdate(key, update);
        documentChanged(page.id, rowId);
      },
    };
  } finally {
    ydoc.destroy();
  }
}

const CONTAINERS = ["bulletList", "orderedList", "taskList", "blockquote", "callout", "toggle", "columns", "tabs"];
export type BlockHit = { pageId: string; pageTitle: string; blockId: string | null; index: number; text: string; level: number | null };
// "@" in the editor: headings and blocks of other pages that match. "Page ›
// Heading" (or "Page#Heading") searches the headings of the pages whose
// title matches the first part; a single word the blocks' text, and the
// headings of pages whose title matches it.
export async function searchBlocks(user: Identity, workspaceId: string, raw: string, exclude?: string | null): Promise<BlockHit[]> {
  const query = raw.replace(new RegExp(String.raw`[\u0000-\u001f]`, "g"), " ").trim().slice(0, 200);
  if ([...query].length < 2) return [];
  const split = /\s*(?:›|#|>)\s*/.exec(query);
  const pagePart = split ? query.slice(0, split.index).trim() : "";
  const blockPart = (split ? query.slice(split.index + split[0].length) : query).trim().toLowerCase();
  const pages = (await searchWorkspace(user, workspaceId, pagePart || query, { kind: "document" }))
    .filter((hit) => !hit.rowId && hit.id !== exclude)
    .slice(0, 15);
  const hits: BlockHit[] = [];
  const seen = new Set<string>();
  for (const hit of pages) {
    if (seen.has(hit.id)) continue;
    seen.add(hit.id);
    let page: Page;
    try {
      page = await requirePage(user, hit.id);
    } catch {
      continue;
    }
    if (page.kind !== "document" || await journalLocked(user, page) || await isEncryptedPage(page)) continue;
    const html = (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1))[0]?.html || "";
    if (!html) continue;
    const titleHit = page.title.toLowerCase().includes((pagePart || query).toLowerCase());
    linkableBlocks(htmlDoc(html)).forEach((block, index) => {
      if (hits.length >= 40) return;
      const heading = block.node.type.name === "heading";
      // Boxes and lists hold blocks of their own, which are found instead.
      if (CONTAINERS.includes(block.node.type.name)) return;
      const text = blockText(block.node, 80);
      if (!text) return;
      const own = text.toLowerCase().includes(blockPart);
      // "Page › …": the headings (and with more text the blocks) of a
      // matching page; else blocks whose text matches and the headings of
      // a page whose title matches.
      const wanted = split ? titleHit && own && (heading || !!blockPart) : own || (heading && titleHit);
      if (!wanted) return;
      hits.push({
        pageId: page.id,
        pageTitle: page.title,
        blockId: validBlockId(block.node.attrs.blockId),
        index,
        text,
        level: heading ? Number(block.node.attrs.level) || 1 : null,
      });
    });
  }
  // Headings first, then the rest, each in the order of the search.
  return hits.sort((a, b) => Number(!a.level) - Number(!b.level)).slice(0, 30);
}

// The block ids texts of the workspace link to, by page (or record). The
// Markdown export writes markers ("^id") for these blocks only, so the
// links work again after a re-import and the rest stays clean.
const LINKED = /#page=([0-9a-f-]{36})(?:&(?:amp;)?row=([0-9a-f-]{36}))?&(?:amp;)?block=([\w-]{1,64})/gi;
export async function linkedBlockIds(workspaceId: string) {
  const found = new Map<string, Set<string>>();
  // Raw: sql.instr() is the dialect's substring search.
  const sources = await all<{ html: string }>(
    `SELECT d.html FROM documents d JOIN pages p ON p.id=d.page_id
     WHERE p.workspace_id=? AND p.deleted_at IS NULL AND ${sql.instr("d.html", `'block='`)}>0
     UNION ALL
     SELECT d.html FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id
     WHERE p.workspace_id=? AND p.deleted_at IS NULL AND ${sql.instr("d.html", `'block='`)}>0`,
    workspaceId,
    workspaceId,
  );
  for (const { html } of sources)
    for (const match of html.matchAll(LINKED)) {
      const key = match[2] || match[1];
      (found.get(key) ?? found.set(key, new Set()).get(key)!).add(match[3]);
    }
  return found;
}
