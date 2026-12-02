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
import { recentConfig, subPagesConfig, tocLevel, type RecentConfig, type SubPagesConfig } from "./page-blocks";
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
export type PageListResult = { items: PageListItem[] };

export const pageListParams = z.object({
  page: z.uuid(),
  kind: z.enum(["sub-pages", "recent"]),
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

// GET /api/page-list: the list of a block on the page `page` (read rights).
export async function pageList(user: Identity, params: z.infer<typeof pageListParams>): Promise<PageListResult> {
  const host = await requirePage(user, params.page);
  if (await isEncryptedPage(host)) return { items: [] };
  return params.kind === "sub-pages" ? await subPageList(user, host, subPagesConfig(params.config)) : await recentPageList(user, host, recentConfig(params.config));
}

// ---- exports: static lists ----

const untitled = () => ct("Ohne Titel", "Untitled");
const link = (item: PageListItem) => `<a href="/#page=${item.id}">${escaped(item.title || untitled())}</a>`;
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

const BLOCK = /<div\b[^>]*\bdata-(toc-block|sub-pages|recent-pages)="([^"]*)"[^>]*>[\s\S]*?<\/div>/g;
const unescape = (value: string) =>
  value.replace(/&(quot|amp|lt|gt|#39|#x27|apos);/g, (_, e: string) => ({ quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'", "#x27": "'", apos: "'" })[e] ?? "");

// A document's HTML with the knowledge-base blocks as static lists, for
// the person exporting. The status badge stays (each exporter writes it).
export async function expandPageBlocks(user: Identity, host: Page, html: string) {
  if (!/data-(toc-block|sub-pages|recent-pages)=/.test(html)) return html;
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
