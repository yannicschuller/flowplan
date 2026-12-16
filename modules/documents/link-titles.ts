// Link texts follow renames: a link to a page or record whose text is the
// old title gets the new title. Links with their own wording stay as they
// are. Block links (#88, "Page › start of the block") keep their block
// part and get the new title in front. Only documents the person may edit
// are changed.
import { Transform } from "@tiptap/pm/transform";
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { eq } from "drizzle-orm";
import { all, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { requirePage } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { rewriteDocument } from "@/modules/document-model/document-rewrite";
import { assertRowAccess } from "@/modules/record-access/row-access";
import type { Identity, Page } from "@/modules/shared/types";
import { BLOCK_LINK_SEPARATOR } from "../document-model/block-ids";
import { PAGE_CHIP, chipTitle } from "../document-model/page-chip";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";

type Target = { pageId: string; rowId?: string };
const address = /#page=([0-9a-f-]{36})(?:&row=([0-9a-f-]{36}))?$/i;

export function linksTo(href: string, target: Target) {
  const match = address.exec(href.trim());
  return !!match && match[1] === target.pageId && (match[2] || undefined) === target.rowId;
}
const blockAddress = /#page=([0-9a-f-]{36})(?:&row=([0-9a-f-]{36}))?&block=[\w-]{1,64}$/i;
export function linksToBlockOf(href: string, target: Target) {
  const match = blockAddress.exec(href.trim());
  return !!match && match[1] === target.pageId && (match[2] || undefined) === target.rowId;
}

// Runs of text in one block that carry the same link to the target.
export function retitleLinks(doc: PMNode, target: Target, before: string, after: string) {
  const ranges: { from: number; to: number; text: string; marks: readonly Mark[] }[] = [];
  doc.descendants((block, blockPos) => {
    if (!block.isTextblock) return true;
    let run: { from: number; to: number; text: string; href: string; marks: readonly Mark[]; block: boolean } | null = null;
    const close = () => {
      if (run && !run.block && run.text.trim() === before.trim()) ranges.push({ ...run, text: after });
      // "Old title › text" → "New title › text".
      const prefix = before.trim() + BLOCK_LINK_SEPARATOR;
      if (run?.block && run.text.trimStart().startsWith(prefix))
        ranges.push({ ...run, text: after.trim() + BLOCK_LINK_SEPARATOR + run.text.trimStart().slice(prefix.length) });
      run = null;
    };
    block.forEach((child, offset) => {
      const link = child.isText ? child.marks.find((mark) => mark.type.name === "link") : undefined;
      const href = z.string().safeParse(link?.attrs.href).data ?? "";
      const toBlock = !!link && linksToBlockOf(href, target);
      if (!link || (!toBlock && !linksTo(href, target))) return close();
      const from = blockPos + 1 + offset;
      if (run && run.href === href && run.to === from) {
        run.to = from + child.nodeSize;
        run.text += child.text;
      } else {
        close();
        run = { from, to: from + child.nodeSize, text: child.text || "", href, marks: child.marks, block: toBlock };
      }
    });
    close();
    return false;
  });
  // Page links as chips (#466): the chip's text, same rules.
  const chips: { pos: number; attrs: Record<string, JsonValue | undefined> }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== PAGE_CHIP) return true;
    const href = String(node.attrs.href || "");
    const title = String(node.attrs.title || "");
    if (linksTo(href, target) && title.trim() === before.trim()) chips.push({ pos, attrs: { ...node.attrs, title: chipTitle(after) } });
    const prefix = before.trim() + BLOCK_LINK_SEPARATOR;
    if (linksToBlockOf(href, target) && title.trimStart().startsWith(prefix))
      chips.push({ pos, attrs: { ...node.attrs, title: chipTitle(after.trim() + BLOCK_LINK_SEPARATOR + title.trimStart().slice(prefix.length)) } });
    return false;
  });
  if (!ranges.length && !chips.length) return null;
  const tr = new Transform(doc);
  // Attribute changes keep every position: the chips first.
  for (const chip of chips) tr.setNodeMarkup(chip.pos, undefined, chip.attrs, doc.nodeAt(chip.pos)!.marks);
  for (const range of ranges.reverse()) tr.replaceWith(range.from, range.to, doc.type.schema.text(range.text, range.marks));
  return tr.doc;
}

// Called when a page or record is renamed; returns the updates to send to
// open editors once the transaction is stored.
export async function followRename(user: Identity, workspaceId: string, target: Target, before: string, after: string) {
  const publish: (() => void)[] = [];
  if (!before.trim() || !after.trim() || before === after) return publish;
  const id = target.rowId || target.pageId;
  // Raw: sql.instr() is the dialect's substring search.
  const sources = [
    ...await all<{ page_id: string; row_id: null }>(
      `SELECT d.page_id,NULL row_id FROM documents d JOIN pages p ON p.id=d.page_id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL AND ${sql.instr("d.html", "?")}>0 LIMIT 200`,
      workspaceId,
      id,
    ),
    ...await all<{ page_id: string; row_id: string }>(
      `SELECT r.page_id,r.id row_id FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL AND ${sql.instr("d.html", "?")}>0 LIMIT 200`,
      workspaceId,
      id,
    ),
  ];
  const pages = new Map<string, Page | null>();
  for (const source of sources) {
    try {
      if (!pages.has(source.page_id)) {
        const page = await requirePage(user, source.page_id, true);
        pages.set(source.page_id, page.locked || await journalLocked(user, page) ? null : page);
      }
      const page = pages.get(source.page_id);
      if (!page) continue;
      if (source.row_id) {
        const [row] = await orm
          .select({ id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by })
          .from(rowsTable)
          .where(eq(rowsTable.id, source.row_id));
        await assertRowAccess(user, page, row, true);
      } else if (page.kind === "whiteboard") {
        // Mentions in a board's texts (#567, modules/whiteboards/whiteboard.ts).
        const { retitleBoardMentions } = await import("@/modules/whiteboards/whiteboard");
        await retitleBoardMentions(page, target, before, after);
        continue;
      } else if (page.kind !== "document") continue;
      const result = await rewriteDocument(page.id, source.row_id, user.id, (doc) => retitleLinks(doc, target, before, after));
      if (result) publish.push(result.publish);
    } catch {
      // No permission or no document: that text keeps its wording.
      if (!pages.has(source.page_id)) pages.set(source.page_id, null);
    }
  }
  return publish;
}
