// The lists of the knowledge-base blocks (#807, lib/page-blocks.ts), worked
// out for whoever reads the page: the sub-pages of a page and the pages of
// its space (or workspace) changed last. Only pages the reader may open
// are listed – not in the trash, not archived (#806), no synced blocks'
// pages, no template drafts, nothing behind a journal PIN not entered and
// nothing of an end-to-end encrypted space. For the exports
// (expandPageBlocks) the blocks become static lists at export time.
import { z } from "zod";
import { all } from "./db";
import { pageRole, requirePage } from "./permissions";
import { lockedPageIds } from "./journal-extras";
import { isEncryptedPage } from "./e2ee-server";
import { escaped } from "./document-server";
import { ct } from "./content-locale";
import { filterAsync } from "./each-async";
import { libraryNavConfig, recentConfig, subPagesConfig, tocLevel, type DiscoveryBlock, type LibraryNavConfig, type RecentConfig, type SubPagesConfig } from "./page-blocks";
import { textBacklinks } from "./text-backlinks";
import { recordBacklinks } from "./relation-backlinks";
import { unlinkedMentions } from "./page-graph";
import { offThread } from "./worker-pool";
import { discoveryFilter, userDiscoveryLists } from "./discovery-lists-server";
import { groupDiscovery } from "./discovery-lists";
import { requireRow } from "./row-documents";
import { requireUnlocked } from "./journal-extras";
import { libraryIndex } from "./library";
import { libraryPages } from "./library-server";
import type { Identity, Page } from "./types";

export type PageListItem = {
  id: string;
  title: string;
  icon: string;
  kind: string;
  // 0 for the page's own sub-pages, 1 and 2 below them.
  depth: number;
  updatedAt: string;
  // "Recently updated": who changed the page last.
  editor?: string;
};
export type PageListResult = { items: PageListItem[]; library?: LibraryNav; entries?: DiscoveryBlockEntry[] };
// "Verlinkt von" and "Nicht verlinkte Erwähnungen" as blocks (#2011): what
// the lists below the page or record hold for this reader.
export type DiscoveryBlockEntry = {
  id: string;
  rowId?: string;
  title: string;
  icon: string;
  kind: string;
  pageTitle?: string;
  space?: { id: string; name: string };
  // "Verknüpft von" a record: the relation property.
  field?: string;
  // Mentions: the sentence, and the alias it uses.
  snippet?: string;
  alias?: string;
};

// The library block (#1980): a shelf's books with their chapters, or one
// book with its chapters and their pages. In the shapes the library's own
// components draw (components/library-parts.tsx).
type NavPage = { id: string; title: string; icon: string; kind: string; cover: string };
type NavEntry = { page: NavPage; below: number };
export type LibraryNavBook = { page: NavPage; pages: number; updatedAt: string | null; chapters: (NavEntry & { pages: NavEntry[] })[] };
export type LibraryNav = {
  workspaceId: string;
  // null: nothing chosen and the page is in no book, or not there for the reader.
  found: { spaceId: string; title: string; of: "shelf" | "book"; books: LibraryNavBook[] } | null;
  // The page the block is on and the way down to it from its book (ids).
  path: string[];
};

export const pageListParams = z.object({
  page: z.uuid(),
  // The record whose text holds the block (its database is `page`).
  row: z.uuid().optional(),
  kind: z.enum(["sub-pages", "recent", "library", "backlinks", "mentions"]),
  config: z.string().max(2000).optional(),
});

const LISTED = "deleted_at IS NULL AND archived_at IS NULL AND COALESCE(synced,0)=0 AND template_draft IS NULL";
const MAX_ITEMS = 500;

// Who may see a page of the list: read rights, no PIN, not encrypted.
async function readableFilter(user: Identity, workspaceId: string) {
  const locked = await lockedPageIds(user, workspaceId);
  return (pages: Page[]) => filterAsync(pages, async (p) => !locked.has(p.id) && !!(await pageRole(user, p)) && !(await isEncryptedPage(p)));
}

export async function subPageList(user: Identity, host: Page, config: SubPagesConfig): Promise<PageListResult> {
  const readable = await readableFilter(user, host.workspace_id);
  const tagged = config.tag
    ? new Set(
        (await all<{ page_id: string }>(
          "SELECT l.page_id FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE t.workspace_id=? AND LOWER(t.name)=LOWER(?)",
          host.workspace_id,
          config.tag,
        )).map((r) => r.page_id),
      )
    : null;
  const order = (pages: Page[]) =>
    config.sort === "title"
      ? [...pages].sort((a, b) => a.title.localeCompare(b.title, "de", { numeric: true }))
      : config.sort === "updated"
        ? [...pages].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        : pages;
  // Level by level: a page the reader may not open hides its sub-pages too
  // (as in the sidebar).
  const children = new Map<string, Page[]>();
  let level = [host.id];
  for (let depth = 0; depth < config.depth && level.length; depth++) {
    const found = await readable(
      await all<Page>(
        `SELECT * FROM pages WHERE parent_id IN (${level.map(() => "?").join(",")}) AND parent_row_id IS NULL AND ${LISTED} ORDER BY position,id`,
        ...level,
      ),
    );
    for (const page of found) (children.get(page.parent_id!) ?? children.set(page.parent_id!, []).get(page.parent_id!)!).push(page);
    level = found.map((p) => p.id);
  }
  const items: PageListItem[] = [];
  const walk = (parent: string, depth: number) => {
    for (const page of order(children.get(parent) || [])) {
      if (items.length >= MAX_ITEMS) return;
      // With a tag: only the pages that carry it, as one flat list.
      if (!tagged || tagged.has(page.id))
        items.push({ id: page.id, title: page.title, icon: page.icon, kind: page.kind, depth: tagged ? 0 : depth, updatedAt: page.updated_at });
      walk(page.id, depth + 1);
    }
  };
  walk(host.id, 0);
  return { items };
}

export async function recentPageList(user: Identity, host: Page, config: RecentConfig): Promise<PageListResult> {
  const readable = await readableFilter(user, host.workspace_id);
  const scope = config.scope === "space" ? " AND space_id=?" : "";
  const items: Page[] = [];
  // Read in batches until enough readable pages are found.
  for (let offset = 0; items.length < config.limit && offset < 2000; offset += 200) {
    const batch = await all<Page>(
      `SELECT * FROM pages WHERE workspace_id=?${scope} AND id<>? AND ${LISTED}${config.journal ? "" : " AND journal_date IS NULL"} ORDER BY updated_at DESC,id LIMIT 200 OFFSET ${offset}`,
      host.workspace_id,
      ...(scope ? [host.space_id] : []),
      host.id,
    );
    items.push(...(await readable(batch)));
    if (batch.length < 200) break;
  }
  const shown = items.slice(0, config.limit);
  const editors = new Map<string, string>();
  if (shown.length)
    for (const e of await all<{ page_id: string; name: string }>(
      `SELECT e.page_id,u.name FROM page_edits e JOIN users u ON u.id=e.user_id WHERE e.page_id IN (${shown.map(() => "?").join(",")}) ORDER BY e.at`,
      ...shown.map((p) => p.id),
    ))
      editors.set(e.page_id, e.name);
  return {
    items: shown.map((p) => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, depth: 0, updatedAt: p.updated_at, editor: editors.get(p.id) || "" })),
  };
}

const navPage = (p: Page): NavPage => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, cover: p.cover || "" });
const navEntry = (e: { page: Page; below: number }): NavEntry => ({ page: navPage(e.page), below: e.below });

// Without archived pages, template drafts and what is below them.
function listedOnly(pages: Page[]) {
  const out = new Set(pages.filter((p) => p.archived_at || p.template_draft).map((p) => p.id));
  if (!out.size) return pages;
  const parents = new Map(pages.map((p) => [p.id, p.parent_id]));
  const left = (id: string) => {
    const seen = new Set<string>();
    for (let at: string | null | undefined = id; at && !seen.has(at); at = parents.get(at)) {
      if (out.has(at)) return false;
      seen.add(at);
    }
    return true;
  };
  return pages.filter((p) => left(p.id));
}

export async function libraryNav(user: Identity, host: Page, config: LibraryNavConfig): Promise<LibraryNav> {
  // The library's own pages for this reader: rights, PIN, protected pages.
  const { spaces, pages: readable } = await libraryPages(user, host.workspace_id);
  const pages = listedOnly(readable);
  const place = (id: string) => {
    const space = spaces.find((s) => s.id === pages.find((p) => p.id === id)?.space_id);
    return space && libraryIndex(pages, space.id).places.get(id);
  };
  const own = place(host.id);
  const path = own?.path.map((p) => p.id) ?? [];
  const spaceId = config.shelf ?? (config.book ? pages.find((p) => p.id === config.book)?.space_id : own?.spaceId);
  const space = spaces.find((s) => s.id === spaceId);
  const none = { workspaceId: host.workspace_id, found: null, path };
  if (!space) return none;
  const { books } = libraryIndex(pages, space.id);
  if (config.shelf)
    return {
      ...none,
      found: {
        spaceId: space.id,
        title: space.name,
        of: "shelf",
        books: books.map((b) => ({ page: navPage(b.page), pages: b.pages, updatedAt: b.updatedAt, chapters: b.chapters.map((c) => ({ ...navEntry(c), pages: [] })) })),
      },
    };
  const book = books.find((b) => b.page.id === (config.book ?? own?.book.id));
  if (!book) return none;
  return {
    ...none,
    found: {
      spaceId: space.id,
      title: book.page.title,
      of: "book",
      books: [{ page: navPage(book.page), pages: book.pages, updatedAt: book.updatedAt, chapters: book.chapters.map((c) => ({ ...navEntry(c), pages: c.pages.map(navEntry) })) }],
    },
  };
}

// The same lists, rights and choices as below the page or record.
export async function discoveryEntries(user: Identity, host: Page, rowId: string | undefined, list: DiscoveryBlock): Promise<DiscoveryBlockEntry[]> {
  await requireUnlocked(user, host);
  if (rowId) await requireRow(user, host.id, rowId);
  if (list === "mentions") return (await offThread("page.mentions", [user, host, rowId], () => unlinkedMentions(user, host, rowId), { ifFree: true })).map((m) => ({ ...m, kind: m.rowId ? "record" : "document" }));
  if (!rowId) return await textBacklinks(user, host, undefined, undefined, { filter: await discoveryFilter(user, host) });
  return (await recordBacklinks(user, host.id, rowId)).map(({ pageId, ...link }) => ({ ...link, id: pageId, icon: link.icon ?? "", kind: link.kind ?? "record", ...(link.rowId ? {} : { pageTitle: undefined }) }));
}

// GET /api/page-list: the list of a block on the page `page` (read rights).
export async function pageList(user: Identity, params: z.infer<typeof pageListParams>): Promise<PageListResult> {
  const host = await requirePage(user, params.page);
  if (await isEncryptedPage(host)) return { items: [] };
  if (params.kind === "backlinks" || params.kind === "mentions") return { items: [], entries: await discoveryEntries(user, host, params.row, params.kind) };
  if (params.kind === "library") return { items: [], library: await libraryNav(user, host, libraryNavConfig(params.config)) };
  return params.kind === "sub-pages" ? await subPageList(user, host, subPagesConfig(params.config)) : await recentPageList(user, host, recentConfig(params.config));
}

// ---- exports: static lists ----

const untitled = () => ct("Ohne Titel", "Untitled");
const link = (item: { id: string; title: string }) => `<a href="/#page=${item.id}">${escaped(item.title || untitled())}</a>`;
// Items with a depth as nested lists.
function nestedList(items: { depth: number; html: string }[]) {
  let html = "",
    depth = -1;
  for (const item of items) {
    const target = Math.min(item.depth, depth + 1);
    if (target > depth) html += "<ul>".repeat(target - depth);
    else html += "</li></ul>".repeat(depth - target) + "</li>";
    html += `<li><p>${item.html}</p>`;
    depth = target;
  }
  return depth >= 0 ? html + "</li></ul>".repeat(depth + 1) : "";
}
const empty = (text: string) => `<p><em>${escaped(text)}</em></p>`;
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " })[e] ?? "")
    .trim();

// The table of contents of a document's HTML: its headings down to `level`.
export function tocHtml(html: string, level: number) {
  const headings = [...html.matchAll(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/g)]
    .map((m) => ({ level: Number(m[1]), text: plain(m[2]) }))
    .filter((h) => h.level <= level && h.text);
  if (!headings.length) return "";
  const top = Math.min(...headings.map((h) => h.level));
  return nestedList(headings.map((h) => ({ depth: h.level - top, html: escaped(h.text) })));
}

// The books of a library block as links: a shelf's books with their
// chapters, a book's chapters with their pages.
function libraryList(of: "shelf" | "book", books: LibraryNavBook[], shown: (page: NavPage) => string = link) {
  const items: { depth: number; html: string }[] = [];
  for (const book of books) {
    if (of === "shelf") items.push({ depth: 0, html: shown(book.page) });
    for (const chapter of book.chapters) {
      items.push({ depth: of === "shelf" ? 1 : 0, html: shown(chapter.page) });
      for (const entry of chapter.pages) items.push({ depth: 1, html: shown(entry.page) });
    }
  }
  return nestedList(items);
}

const BLOCK = /<div\b[^>]*\bdata-(toc-block|sub-pages|recent-pages|library-nav)="([^"]*)"[^>]*>[\s\S]*?<\/div>/g;
const unescape = (value: string) =>
  value.replace(/&(quot|amp|lt|gt|#39|#x27|apos);/g, (_, e: string) => ({ quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'", "#x27": "'", apos: "'" })[e] ?? "");

// "Verlinkt von" or "Nicht verlinkte Erwähnungen" as a list with its
// heading, grouped as the person has it.
async function discoveryListHtml(user: Identity, host: Page, rowId: string | undefined, list: DiscoveryBlock) {
  const entries = await discoveryEntries(user, host, rowId, list);
  const title = list === "mentions" ? ct("Nicht verlinkte Erwähnungen", "Unlinked mentions") : rowId ? ct("Verknüpft von", "Linked from") : ct("Verlinkt von", "Linked from");
  const { group } = await userDiscoveryLists(user.id);
  const groups = groupDiscovery(entries, group, (e) => ({ space: e.space, database: e.rowId ? { id: e.id, name: e.pageTitle || "" } : undefined }));
  const item = (e: DiscoveryBlockEntry) => {
    const detail = [group === "database" ? "" : e.pageTitle, e.field, e.snippet].filter(Boolean).join(" · ");
    return `<a href="/#page=${e.id}${e.rowId ? `&amp;row=${e.rowId}` : ""}">${escaped(e.title || untitled())}</a>${detail ? ` – ${escaped(detail)}` : ""}`;
  };
  const items = groups.flatMap((g) =>
    group === "none" ? g.items.map((e) => ({ depth: 0, html: item(e) })) : [{ depth: 0, html: escaped(g.name || ct("Seiten", "Pages")) }, ...g.items.map((e) => ({ depth: 1, html: item(e) }))],
  );
  return `<p><strong>${escaped(title)}</strong></p>${nestedList(items) || empty(ct("Keine Einträge", "No entries"))}`;
}

// A document's HTML with the knowledge-base blocks as static lists, for
// the person exporting. The status badge stays (each exporter writes it).
// `rowId`: the record of the database `host` whose text it is.
export async function expandPageBlocks(user: Identity, host: Page, html: string, rowId?: string) {
  if (!/data-(toc-block|sub-pages|recent-pages|library-nav)=/.test(html)) return html;
  const parts: string[] = [];
  let last = 0;
  for (const match of html.matchAll(BLOCK)) {
    parts.push(html.slice(last, match.index));
    last = match.index! + match[0].length;
    const [, kind, raw] = match;
    try {
      if (kind === "toc-block") parts.push(tocHtml(html, tocLevel(unescape(raw))));
      else if (kind === "sub-pages") {
        const { items } = await subPageList(user, host, subPagesConfig(unescape(raw)));
        parts.push(items.length ? nestedList(items.map((item) => ({ depth: item.depth, html: link(item) }))) : empty(ct("Keine Unterseiten", "No sub-pages")));
      } else if (kind === "library-nav") {
        const { found } = await libraryNav(user, host, libraryNavConfig(unescape(raw)));
        parts.push((found && libraryList(found.of, found.books)) || empty(ct("Keine Seiten", "No pages")));
      } else if (recentConfig(unescape(raw)).list) {
        parts.push(await discoveryListHtml(user, host, rowId, recentConfig(unescape(raw)).list!));
      } else {
        const { items } = await recentPageList(user, host, recentConfig(unescape(raw)));
        parts.push(
          items.length
            ? nestedList(items.map((item) => ({ depth: 0, html: `${link(item)} – ${escaped([item.editor, item.updatedAt.slice(0, 10)].filter(Boolean).join(" · "))}` })))
            : empty(ct("Keine Seiten", "No pages")),
        );
      }
    } catch {
      parts.push("");
    }
  }
  parts.push(html.slice(last));
  return parts.join("");
}

// A document read through a publication or share link: its library blocks as
// lists of links to the pages the link serves (`served`, their stored rows)
// and nothing else. A shelf or book of which nothing is served is not
// named: the block goes. publishedHtml() then writes the links' addresses.
export function publishedLibraryBlocks(html: string, hostId: string, served: readonly Page[]) {
  if (!html.includes("data-library-nav=")) return html;
  const pages = listedOnly([...served]);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const shown = (page: NavPage) => (page.id === hostId ? `<strong>${link(page)}</strong>` : link(page));
  return html.replace(BLOCK, (whole, kind: string, raw: string) => {
    if (kind !== "library-nav") return whole;
    const config = libraryNavConfig(unescape(raw));
    let id = config.book ?? (config.shelf ? undefined : hostId);
    // The page's own book: up to the top of its space, as far as served.
    for (let steps = 0; !config.book && id && byId.get(id)?.parent_id && steps < 64; steps++) id = byId.get(id)!.parent_id!;
    const spaceId = config.shelf ?? (id && byId.get(id)?.space_id);
    if (!spaceId) return "";
    // Only real books: a page whose book the link does not serve is none.
    const books = libraryIndex(pages, spaceId).books.filter((b) => !b.page.parent_id && (config.shelf || b.page.id === id));
    return libraryList(
      config.shelf ? "shelf" : "book",
      books.map((b) => ({
        page: navPage(b.page),
        pages: b.pages,
        updatedAt: null,
        chapters: b.chapters.map((c) => ({ ...navEntry(c), pages: config.shelf ? [] : c.pages.map(navEntry) })),
      })),
      shown,
    );
  });
}
