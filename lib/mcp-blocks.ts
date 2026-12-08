// Flowplan's own blocks over MCP (#920): the directives of
// lib/markdown-directives.ts written with the rights of the token's person
// and read losslessly.
//
// Writing: the Markdown import (lib/markdown-html.ts) asks its `directive`
// lookup, answered here from the database –
//   - a person may be mentioned when they are an active member of the
//     page's workspace who may open the page, and the writer is no guest
//     there (guests see nobody, like the editor's mention list,
//     lib/inline-comments.ts); the label is the person's name (a label read
//     with the text stays as it was),
//   - pages are mentioned and embedded only when the writer may read them
//     (and they are in the same workspace), "![[Title#Section]]" names a
//     document the writer may read,
//   - a tag (#984) is one of the page's workspace and space (an unknown
//     one stays its "#Name" as text; no tag is created),
//   - a day of the journal is the one "@heute" links (lib/journal-days.ts
//     journalDayLink: today's entry may be created, other days must exist),
//   - placeholders (::synced, ::query, ::database) only keep a block that
//     the text being changed holds; a link card keeps its picture only when
//     the text already has that card with it (no new outside addresses that
//     load when someone opens the page, like images, lib/mcp.ts ownImageSrc).
// The HTML then goes through the same cleaning as every import
// (cleanHtml) and is saved like an edit in the editor.
import { HttpError } from "./auth";
import { all, one } from "./db";
import { cleanHtml, htmlJson, jsonHtml } from "./document-server";
import { documentSchema } from "./document-schema";
import { filterAsync } from "./each-async";
import { journalDayLink } from "./journal-days";
import { DirectiveError, KEPT_BLOCKS, keepKey } from "./markdown-directives";
import { markdownToHtmlAsync } from "./markdown-import";
import { htmlToMarkdown, type MarkdownContext } from "./markdown";
import { findEmbedPage } from "./page-embed";
import { isGuest, pageRole, requirePage } from "./permissions";
import { withLookups } from "./resolve-ahead";
import type { Identity, Page } from "./types";
import { parseTaskAssignees } from "./task-assignee";

// What the stored text holds that a write may keep: blocks behind
// placeholders, mention labels, link card pictures.
type Existing = { kept: Map<string, string>; labels: Set<string>; pictures: Set<string> };
function existingBlocks(html: string | null | undefined): Existing {
  const existing: Existing = { kept: new Map(), labels: new Set(), pictures: new Set() };
  if (!html) return existing;
  const doc = documentSchema().nodeFromJSON(htmlJson(cleanHtml(html)));
  doc.descendants((node) => {
    if (Object.values(KEPT_BLOCKS).includes(node.type.name))
      existing.kept.set(`${node.type.name}\u0000${keepKey(node)}`, jsonHtml({ type: "doc", content: [node.toJSON()] }));
    if (node.type.name === "mention") existing.labels.add(`${node.attrs.userId}\u0000${node.attrs.label}`);
    // The people a task is given to (#998), written as mentions after "👤".
    if (node.type.name === "taskItem") for (const p of parseTaskAssignees(node.attrs.assignees)) existing.labels.add(`${p.id}\u0000${p.name}`);
    if (node.type.name === "linkCard" && node.attrs.image) existing.pictures.add(`${node.attrs.url}\u0000${node.attrs.image}`);
    return true;
  });
  return existing;
}

const refused = (message: string) => new HttpError(400, message);
// A page the writer may read, in the host's workspace.
async function readablePage(user: Identity, workspaceId: string, pageId: string) {
  let page: Page;
  try {
    page = await requirePage(user, pageId);
  } catch {
    throw refused("Diese Seite gibt es nicht oder du kannst sie nicht lesen.");
  }
  if (page.workspace_id !== workspaceId) throw refused("Diese Seite gibt es nicht oder du kannst sie nicht lesen.");
  return page;
}

export type BlockHost = {
  // The page the text belongs to (a record's: its database): its workspace,
  // who may be mentioned there.
  page: Page;
  // The text as stored before this write (placeholders keep its blocks).
  html?: string | null;
};
// MCP Markdown with directives to editor HTML. `resolve` handles link and
// image addresses as before (lib/mcp.ts mcpMarkdownHref).
export async function mcpMarkdownHtml(
  user: Identity,
  markdown: string,
  host: BlockHost,
  resolve: (href: string, kind: "link" | "image") => string | null,
) {
  let existing: Existing | null = null;
  const stored = () => (existing ??= existingBlocks(host.html));
  const workspaceId = host.page.workspace_id;
  let guest: boolean | null = null;
  let pages: Page[] | null = null;
  const directive = async (kind: string, ...args: string[]): Promise<Record<string, string> | null> => {
    switch (kind) {
      case "user": {
        const [uid, label] = args;
        guest ??= await isGuest(user, workspaceId);
        const person = await one<{ id: string; name: string }>(
          "SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=? AND u.id=? AND u.disabled=0",
          workspaceId,
          uid,
        );
        if (!person || (guest && person.id !== user.id) || !(await pageRole({ ...user, id: person.id }, host.page)))
          throw refused("Diese Person kannst du hier nicht erwähnen.");
        return { label: label && stored().labels.has(`${person.id}\u0000${label}`) ? label : person.name.slice(0, 200) };
      }
      case "page": {
        const page = await readablePage(user, workspaceId, args[0]);
        return { title: page.title };
      }
      case "title": {
        pages ??= await filterAsync(
          await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND archived_at IS NULL", workspaceId),
          async (page) => !!(await pageRole(user, page)),
        );
        const page = findEmbedPage(pages, args[0], host.page.id);
        if (!page) throw refused(`Keine Seite „${args[0].slice(0, 200)}“ zum Einbetten gefunden.`);
        return { id: page.id, title: page.title };
      }
      case "tag": {
        // A tag of the page's workspace that its pages may use (its own
        // space's or the whole workspace's); its current name (#984).
        const tag = await one<{ id: string; name: string }>(
          "SELECT id,name FROM page_tags WHERE id=? AND workspace_id=? AND (space_id IS NULL OR space_id=?)",
          args[0],
          workspaceId,
          host.page.space_id,
        );
        return tag ? { name: tag.name } : null;
      }
      case "day": {
        const day = await journalDayLink(user, workspaceId, { date: args[0], today: new Date().toISOString().slice(0, 10), fromPageId: host.page.id });
        return { id: day.dayId, title: day.title };
      }
      case "keep": {
        const html = stored().kept.get(`${KEPT_BLOCKS[args[0]]}\u0000${args[1]}`);
        if (!html)
          throw new HttpError(
            409,
            "Ein Platzhalter (::synced, ::query oder ::database) passt zu keinem Block dieses Texts. Lies ihn neu mit read_page; neue Blöcke dieser Art legt MCP noch nicht an.",
          );
        return { html };
      }
      case "image":
        return { image: stored().pictures.has(`${args[0]}\u0000${args[1]}`) ? args[1] : "" };
      default:
        return null;
    }
  };
  try {
    return await markdownToHtmlAsync(markdown, resolve, { directive });
  } catch (error) {
    if (error instanceof DirectiveError) throw refused(error.message);
    throw error;
  }
}

// A record's document (get_record) in the same lossless form as read_page:
// embedded pages by title when the reader may read them.
export async function directiveMarkdown(user: Identity, html: string, context: MarkdownContext) {
  return await withLookups<MarkdownContext, string>(
    {
      ...context,
      embed: async (pageId: string) => {
        try {
          return { title: (await requirePage(user, pageId)).title };
        } catch {
          return null;
        }
      },
    },
    (lookups) => htmlToMarkdown(html, lookups, { directives: true }),
  );
}
