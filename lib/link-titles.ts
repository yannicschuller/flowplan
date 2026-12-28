// Link texts follow renames: a link to a page or record whose text is the
// old title gets the new title. Links with their own wording stay as they
// are. Block links (#88, "Page › start of the block") keep their block
// part and get the new title in front. Only documents the person may edit
// are changed.
//
// A document has one text per link for all its readers. Where some of them
// may not open the target (lib/link-labels-server.ts everyReaderMayOpen),
// the new title is not written into it: the link gets "…" instead, and
// whoever may open the target sees its current title there
// (lib/link-labels.ts). That holds in every such document, also one the
// person who renames may not edit – its old title there would outlive the
// rename for the people it is kept from.
import { Transform } from "@tiptap/pm/transform";
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { all, one, sql } from "./db";
import { everyReaderMayOpen } from "./link-labels-server";
import { TITLE_PLACEHOLDER } from "./link-labels";
import { requirePage } from "./permissions";
import { journalLocked } from "./journal-extras";
import { rewriteDocument } from "./document-rewrite";
import { assertRowAccess } from "./row-access";
import type { Identity, Page } from "./types";
import { BLOCK_LINK_SEPARATOR } from "./block-ids";
import { PAGE_CHIP, chipTitle } from "./page-chip";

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
      const href = typeof link?.attrs.href === "string" ? link.attrs.href : "";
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
  const chips: { pos: number; attrs: Record<string, unknown> }[] = [];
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

// The documents and records' texts that name the page or record, at most 200
// each: those the links table has (lib/text-links.ts), and of the ones
// changed since it was brought up to date those whose text contains the id –
// not a search through every text of the workspace for each rename.
async function linkSources(workspaceId: string, id: string, kind: "p" | "r") {
  const dirty = await all<{ page_id: string; row_id: string }>("SELECT page_id,row_id FROM text_link_dirty");
  const contains = `${sql.instr("d.html", "?")}>0`;
  // `key`: the source's column in the links table.
  const sources = async <T extends { page_id: string }>(select: string, key: "page_id" | "row_id", other: "page_id" | "row_id") => {
    const linked = await all<T>(
      `${select} WHERE d.${key} IN (SELECT ${key} FROM text_links WHERE target=? AND ${other}='') AND p.workspace_id=? AND p.deleted_at IS NULL LIMIT 200`,
      `${kind}:${id}`,
      workspaceId,
    );
    const changed = dirty.map((d) => d[key]).filter(Boolean);
    if (!changed.length || linked.length >= 200) return linked;
    const more = await all<T>(
      `${select} WHERE d.${key} IN ${sql.jsonValues()} AND p.workspace_id=? AND p.deleted_at IS NULL AND ${contains} LIMIT 200`,
      JSON.stringify(changed),
      workspaceId,
      id,
    );
    // A changed text can still be in the links table.
    return [...new Map([...linked, ...more].map((s) => [JSON.stringify(s), s])).values()].slice(0, 200);
  };
  return [
    ...await sources<{ page_id: string; row_id: null }>("SELECT d.page_id,NULL row_id FROM documents d JOIN pages p ON p.id=d.page_id", "page_id", "row_id"),
    ...await sources<{ page_id: string; row_id: string }>(
      "SELECT r.page_id,r.id row_id FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id",
      "row_id",
      "page_id",
    ),
  ];
}

// Called when a page or record is renamed; returns the updates to send to
// open editors once the transaction is stored.
export async function followRename(user: Identity, workspaceId: string, target: Target, before: string, after: string) {
  const publish: (() => void)[] = [];
  if (!before.trim() || !after.trim() || before === after) return publish;
  const sources = await linkSources(workspaceId, target.rowId || target.pageId, target.rowId ? "r" : "p");
  const pages = new Map<string, Page | null>();
  // The new title – or, since the last rename there, back from "…".
  const retitle = (doc: PMNode) => {
    const once = retitleLinks(doc, target, before, after);
    return retitleLinks(once ?? doc, target, TITLE_PLACEHOLDER, after) ?? once;
  };
  const cover = (doc: PMNode) => retitleLinks(doc, target, before, TITLE_PLACEHOLDER);
  // Asking for each person takes long: only for the first documents where
  // the places alone do not say it, the others get "…".
  let asked = 0;
  const openTo = async (source: Target) => (await everyReaderMayOpen(source, target, { quick: true })) || (asked++ < 10 && (await everyReaderMayOpen(source, target)));
  for (const source of sources) {
    try {
      const open = await openTo({ pageId: source.page_id, ...(source.row_id ? { rowId: source.row_id } : {}) });
      if (!open) {
        const page = (await one<Page>("SELECT * FROM pages WHERE id=?", source.page_id))!;
        if (page.kind === "whiteboard" && !source.row_id) {
          const { retitleBoardMentions } = await import("./whiteboard");
          await retitleBoardMentions(page, target, before, TITLE_PLACEHOLDER);
        } else if (source.row_id || page.kind === "document") {
          const result = await rewriteDocument(page.id, source.row_id, user.id, cover, { touch: false });
          if (result) publish.push(result.publish);
        }
        continue;
      }
      if (!pages.has(source.page_id)) {
        const page = await requirePage(user, source.page_id, true);
        pages.set(source.page_id, page.locked || await journalLocked(user, page) ? null : page);
      }
      const page = pages.get(source.page_id);
      if (!page) continue;
      if (source.row_id) {
        const row = (await all<{ id: string; access: string; created_by: string }>(
          "SELECT id,access,created_by FROM rows WHERE id=?",
          source.row_id,
        ))[0];
        await assertRowAccess(user, page, row, true);
      } else if (page.kind === "whiteboard") {
        // Mentions in a board's texts (#567, lib/whiteboard.ts).
        const { retitleBoardMentions } = await import("./whiteboard");
        await retitleBoardMentions(page, target, before, after);
        await retitleBoardMentions(page, target, TITLE_PLACEHOLDER, after);
        continue;
      } else if (page.kind !== "document") continue;
      const result = await rewriteDocument(page.id, source.row_id, user.id, retitle);
      if (result) publish.push(result.publish);
    } catch {
      // No permission or no document: that text keeps its wording.
      if (!pages.has(source.page_id)) pages.set(source.page_id, null);
    }
  }
  return publish;
}
