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
//   - a record's property (#1885) is one the writer may read,
//   - a day of the journal is the one "@heute" links (lib/journal-days.ts
//     journalDayLink: today's entry may be created, other days must exist),
//   - synced, query and linked database blocks (phase 2): a block the
//     text being changed already holds stays as stored, unchecked (a round
//     trip never fails on someone else's block); a new one is checked –
//       ::synced{id=…} a synced block the writer may read (its page is one
//         of the workspace's synced blocks, not behind a PIN),
//       :::synced … ::: a new one, made like the editor's "synced.create"
//         below the page, with this content converted with the same rights,
//       ::query{…} a valid definition (lib/query-block-directive.ts) whose
//         collection, space, page and person the writer may see,
//       ::database{source=… view=…} a database the writer may read, its
//         view (or first view) copied as the editor's picker does;
//     the phase-1 placeholders ({keep=…}) only keep a block of the text,
//   - ::file (#1932) shows an uploaded file the writer may read, as the
//     block the editor makes of it (lib/file-blocks.ts); one the text holds
//     stays unchecked, an outside embed (::embed{url=…}) only stays,
//   - a link card keeps its picture only when
//     the text already has that card with it (no new outside addresses that
//     load when someone opens the page, like images, lib/mcp.ts ownImageSrc).
// The HTML then goes through the same cleaning as every import
// (cleanHtml) and is saved like an edit in the editor.
import { randomUUID } from "node:crypto";
import { HttpError } from "./auth";
import { command, pageData } from "./api";
import { getCollection } from "./collections";
import { lockedPageIds } from "./journal-extras";
import { linkedViewsSchema } from "./linked-views";
import { effectiveQueryConfig } from "./query-block-directive";
import { all, one } from "./db";
import { cleanHtml, htmlJson, jsonHtml } from "./document-server";
import { documentSchema } from "./document-schema";
import { filterAsync } from "./each-async";
import { journalDayLink } from "./journal-days";
import { DirectiveError, KEPT_BLOCKS, keepKey } from "./markdown-directives";
import { markdownToHtmlAsync } from "./markdown-import";
import { htmlToMarkdown, type MarkdownContext } from "./markdown";
import { readableFile, type StoredFile } from "./file-access";
import { uploadedFileBlock, type FileBlock } from "./file-blocks";
import { findEmbedPage } from "./page-embed";
import { isGuest, memberRole, pageRole, requirePage, spaceRole } from "./permissions";
import { withLookups } from "./resolve-ahead";
import type { Identity, Page, Space, View } from "./types";
import { parseTaskAssignees } from "./task-assignee";
import { RECORD_VALUE, recordValueKey, recordValueOfNode } from "./record-value-node";
import { recordValues, recordValueTexts } from "./record-values-server";

// What the stored text holds that a write may keep: blocks behind
// placeholders, mention labels, link card pictures.
// Synced blocks by their page, query blocks by what they show, linked
// databases by their id.
type Existing = {
  kept: Map<string, string>;
  labels: Set<string>;
  pictures: Set<string>;
  synced: Set<string>;
  queries: Map<string, string>;
  linked: Map<string, Record<string, unknown>>;
  values: Set<string>;
  // File blocks and outside embeds by their address.
  media: Map<string, Record<string, unknown>>;
};
const blockHtml = (node: Record<string, unknown>) => jsonHtml({ type: "doc", content: [node] });
function existingBlocks(html: string | null | undefined): Existing {
  const existing: Existing = { kept: new Map(), labels: new Set(), pictures: new Set(), synced: new Set(), queries: new Map(), linked: new Map(), values: new Set(), media: new Map() };
  if (!html) return existing;
  const doc = documentSchema().nodeFromJSON(htmlJson(cleanHtml(html)));
  doc.descendants((node) => {
    if (Object.values(KEPT_BLOCKS).includes(node.type.name))
      existing.kept.set(`${node.type.name}\u0000${keepKey(node)}`, blockHtml(node.toJSON()));
    if (node.type.name === "syncedBlock") existing.synced.add(String(node.attrs.pageId));
    if (node.type.name === "queryBlock") {
      const key = effectiveQueryConfig(String(node.attrs.config || ""));
      if (!existing.queries.has(key)) existing.queries.set(key, blockHtml(node.toJSON()));
    }
    if (node.type.name === "media") existing.media.set(String(node.attrs.src), node.toJSON());
    if (node.type.name === "linkedDatabase") existing.linked.set(String(node.attrs.id), node.toJSON());
    if (node.type.name === "mention") existing.labels.add(`${node.attrs.userId}\u0000${node.attrs.label}`);
    // The people a task is given to (#998), written as mentions after "👤".
    if (node.type.name === "taskItem") for (const p of parseTaskAssignees(node.attrs.assignees)) existing.labels.add(`${p.id}\u0000${p.name}`);
    if (node.type.name === RECORD_VALUE) {
      const ref = recordValueOfNode(node);
      if (ref) existing.values.add(recordValueKey(ref));
    }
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
  // The content of a new synced block: it holds no further new one.
  inSynced?: boolean;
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
  // New synced blocks by the token their HTML holds until they are made.
  const newSynced = new Map<string, string>();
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
      // A record's property (#1885): one the text shows already stays, also
      // one this person may not see; a new one is a property they may read.
      case "value": {
        const [pageId, rowId, fieldId] = args;
        const ref = { pageId, rowId, fieldId };
        if (!stored().values.has(recordValueKey(ref)) && !(await recordValues(user, [ref])).get(recordValueKey(ref)))
          throw refused("Diese Eigenschaft gibt es nicht oder du kannst sie nicht lesen.");
        return { ok: "1" };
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
            "Ein Platzhalter (::synced, ::query oder ::database) passt zu keinem Block dieses Texts. Lies ihn neu mit read_page.",
          );
        return { html };
      }
      case "image":
        return { image: stored().pictures.has(`${args[0]}\u0000${args[1]}`) ? args[1] : "" };
      case "synced": {
        const [pageId] = args;
        if (!stored().synced.has(pageId)) await syncedSource(user, workspaceId, pageId);
        return { html: `<div data-synced-block="${pageId}"></div>` };
      }
      case "syncedNew": {
        if (host.inSynced) throw refused("Ein neuer synchronisierter Block kann keinen weiteren neuen enthalten.");
        const token = randomUUID();
        newSynced.set(token, args[0]);
        return { id: token };
      }
      case "query": {
        const [config] = args;
        const same = stored().queries.get(effectiveQueryConfig(config));
        if (same) return { html: same };
        await checkQuery(user, host.page, config);
        return { html: `<div data-query-block="${escapeAttribute(config)}"></div>` };
      }
      case "linked": {
        const [blockId, source, compact, width] = args;
        const node = stored().linked.get(blockId);
        if (!node)
          throw new HttpError(409, "Diese verknüpfte Datenbank (id=) gibt es in diesem Text nicht. Lies ihn neu mit read_page; eine neue erstellt ::database{source=…}.");
        const attrs = node.attrs as Record<string, unknown>;
        if (source && source !== String(attrs.source).toLowerCase()) throw refused("Die Quelle einer bestehenden verknüpften Datenbank lässt sich nicht ändern; erstelle mit ::database{source=…} eine neue.");
        return { html: blockHtml({ ...node, attrs: { ...attrs, compact: compact === "true", fullWidth: width === "full" } }) };
      }
      case "file": {
        const [fileId, title, display, width] = args;
        const url = `/api/files/${fileId}`;
        const held = stored().media.get(url);
        let block = held as FileBlock | undefined;
        if (!block) {
          let file: StoredFile;
          try {
            file = await readableFile(user, fileId);
          } catch {
            throw refused("Diese Datei gibt es nicht oder du kannst sie nicht lesen.");
          }
          block = uploadedFileBlock({ url, name: file.name, type: file.mime, alt: title || undefined });
        }
        if (display === "pages" && block.attrs?.kind !== "pdf") throw refused("display=pages gibt es in ::file nur für PDFs.");
        if (block.type === "media")
          block = { ...block, attrs: { ...block.attrs, title: title || block.attrs?.title, ...(display ? { display } : {}), width: Number(width) || 100 } };
        return { html: blockHtml(block) };
      }
      case "media": {
        const node = stored().media.get(args[0]);
        if (!node) throw refused("Diese Einbettung (url=) gibt es in diesem Text nicht. Eine neue fügst du in Flowplan ein; hier geht ein Link oder ::linkcard.");
        return { html: blockHtml(node) };
      }
      case "database": {
        const [source, viewId, compact, width] = args;
        const view = await linkedView(user, workspaceId, source, viewId);
        const attrs: Record<string, unknown> = { id: randomUUID(), source, version: "1", views: JSON.stringify([{ ...view, id: randomUUID() }]), compact: compact === "true", fullWidth: width === "full" };
        return { html: blockHtml({ type: "linkedDatabase", attrs }) };
      }
      default:
        return null;
    }
  };
  let html: string;
  try {
    html = await markdownToHtmlAsync(markdown, resolve, { directive });
  } catch (error) {
    // marked adds a line of its own to the message ("Please report this to
    // …"), which hid it from the translation (#1597).
    if (error instanceof DirectiveError) throw refused(error.message.replace(/\nPlease report this to [\s\S]*$/, ""));
    throw error;
  }
  // Each linked database once: two blocks with one id break its views.
  const ids = [...html.matchAll(/data-linked-database="([^"]*)"/g)].map((m) => m[1]);
  if (new Set(ids).size !== ids.length) throw refused("Eine verknüpfte Datenbank (id=) kommt in diesem Text mehrmals vor.");
  // The new synced blocks the text kept: their content converted with the
  // same rights, then made as the editor makes them (below this page,
  // with its permissions), and their tokens replaced by the pages.
  const made = [...newSynced].filter(([token]) => html.includes(`data-synced-block="${token}"`));
  const contents = new Map<string, string>();
  for (const [token, body] of made) contents.set(token, await mcpMarkdownHtml(user, body, { page: host.page, inSynced: true }, resolve));
  for (const [token] of made) {
    const created = (await command(user, { action: "synced.create", pageId: host.page.id, html: contents.get(token) })) as { id: string };
    html = html.replaceAll(`data-synced-block="${token}"`, `data-synced-block="${created.id}"`);
  }
  return html;
}

const escapeAttribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// A synced block the writer may show: its page is one of the workspace's
// synced blocks, readable for them and not behind a journal PIN (as the
// editor's "Synchronisierten Block einfügen" lists them).
async function syncedSource(user: Identity, workspaceId: string, pageId: string) {
  const missing = () => refused("Diesen synchronisierten Block gibt es nicht oder du kannst ihn nicht lesen.");
  let page: Page;
  try {
    page = await readablePage(user, workspaceId, pageId);
  } catch {
    throw missing();
  }
  if (!page.synced) throw refused("Diese Seite ist kein synchronisierter Block.");
  if ((await lockedPageIds(user, workspaceId)).has(page.id)) throw missing();
}

// A query block's collection, space, page and person: ones the writer may
// see in the page's workspace (guests only themselves, as the block's
// settings offer them, lib/query-block-server.ts queryBlockOptions).
async function checkQuery(user: Identity, host: Page, raw: string) {
  if (!raw) return;
  const config = JSON.parse(raw) as { mode: string; source: string; collection: string; tasks: { scope: string; scopeId: string; assignee: string } };
  const workspaceId = host.workspace_id;
  if (config.mode === "items" && config.source === "collection") {
    let visible = false;
    try {
      await getCollection(user, config.collection);
      visible = !!(await one("SELECT 1 FROM collections WHERE id=? AND workspace_id=?", config.collection, workspaceId));
    } catch {
      visible = false;
    }
    if (!visible) throw refused("Diese Sammlung gibt es nicht oder du kannst sie nicht sehen.");
  }
  if (config.mode !== "tasks") return;
  const { scope, scopeId, assignee } = config.tasks;
  if (scope === "space" && scopeId) {
    const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", scopeId, workspaceId);
    if (!space || !(await spaceRole(user, space))) throw refused("Diesen Bereich gibt es nicht oder du kannst ihn nicht lesen.");
  }
  if (scope === "page" && scopeId) await readablePage(user, workspaceId, scopeId);
  if (!["any", "me", "none"].includes(assignee) && assignee !== user.id) {
    if (await isGuest(user, workspaceId)) throw refused("Als Gast kannst du nur nach deinen eigenen Aufgaben fragen (assignee=me).");
    if (!(await memberRole({ ...user, id: assignee }, workspaceId))) throw refused("Diese Person gibt es in diesem Arbeitsbereich nicht.");
  }
}

// The view a new linked database starts with: the one named (or the
// first) of a database the writer may read in the page's workspace, as
// the editor's picker copies it (with its hidden properties and private
// records left to the source's own rules).
async function linkedView(user: Identity, workspaceId: string, source: string, viewId: string): Promise<View> {
  const missing = () => refused("Diese Datenbank gibt es nicht oder du kannst sie nicht lesen.");
  let data: Awaited<ReturnType<typeof pageData>>;
  try {
    await readablePage(user, workspaceId, source);
    data = await pageData(user, source);
  } catch {
    throw missing();
  }
  const database = (data as { page: Page; database?: { views: View[] } }).database;
  if ((data as { page: Page }).page.kind !== "database") throw refused("Diese Seite ist keine Datenbank.");
  if (!database?.views?.length) throw missing();
  const view = viewId ? database.views.find((v) => v.id === viewId) : database.views[0];
  if (!view) throw refused(`Die Datenbank hat keine Ansicht ${viewId.slice(0, 60)}.`);
  linkedViewsSchema.parse([view]);
  return view;
}

// A record's document (get_record) in the same lossless form as read_page:
// embedded pages by title when the reader may read them.
export async function directiveMarkdown(user: Identity, html: string, context: MarkdownContext) {
  const recordValue = await recordValueTexts(user, html);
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
    (lookups) => htmlToMarkdown(html, lookups, { directives: true, recordValue }),
  );
}
