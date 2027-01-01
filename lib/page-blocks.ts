// Knowledge-base blocks (#807): the table of contents, the sub-page list,
// "recently updated" and the inline status badge. Their settings as they
// are stored in the document's HTML, cleaned the same way on the server
// (lib/document-server.ts) and in the browser. Client-safe.
//
//   <div data-toc-block="3"></div>              headings down to level 3
//   <div data-sub-pages='{"depth":2,…}'></div>  this page's sub-pages
//   <div data-recent-pages='{"scope":…}'></div> recently updated pages
//   <div data-recent-pages='{"list":"backlinks"}'></div> "Verlinkt von" of this page (#2011)
//   <div data-recent-pages='{"list":"mentions"}'></div>  its "Nicht verlinkte Erwähnungen"
//   <div data-library-nav='{"view":…}'></div> a shelf or book of the library (#1980)
//   <span data-status-badge="green">Done</span> an inline status badge
//
// The lists are worked out for whoever reads the page (lib/page-blocks-server.ts);
// the stored HTML holds none of them.
//
// The two lists of #2011 are kinds of the "recently updated" block, not
// blocks of their own: an editor left open across the update knows the node
// and keeps it with its settings (it shows the pages changed last there),
// where it would delete an unknown one (lib/document-format.ts).
import { PAGE_TAG_COLORS, type PageTagColor } from "./page-properties";

export const SUB_PAGE_SORTS = ["tree", "title", "updated"] as const;
export type SubPagesConfig = { depth: 1 | 2 | 3; sort: (typeof SUB_PAGE_SORTS)[number]; tag: string };
export const RECENT_SCOPES = ["space", "workspace"] as const;
export const RECENT_LIMITS = [5, 10, 20, 50] as const;
export const DISCOVERY_BLOCKS = ["backlinks", "mentions"] as const;
export type DiscoveryBlock = (typeof DISCOVERY_BLOCKS)[number];
export type RecentConfig = { scope: (typeof RECENT_SCOPES)[number]; limit: number; journal: boolean; list?: DiscoveryBlock };

const object = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  try {
    const value = JSON.parse(String(raw || "{}"));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
};
const pick = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => (values.includes(value as T) ? (value as T) : fallback);

export function subPagesConfig(raw: unknown): SubPagesConfig {
  const o = object(raw);
  const depth = Number(o.depth);
  return {
    depth: depth === 2 || depth === 3 ? depth : 1,
    sort: pick(SUB_PAGE_SORTS, o.sort, "tree"),
    tag: typeof o.tag === "string" ? o.tag.trim().slice(0, 100) : "",
  };
}
export const subPagesAttribute = (raw: unknown) => {
  const c = subPagesConfig(raw);
  return JSON.stringify(c.tag ? c : { depth: c.depth, sort: c.sort });
};

export function recentConfig(raw: unknown): RecentConfig {
  const o = object(raw);
  const limit = Number(o.limit);
  return {
    scope: pick(RECENT_SCOPES, o.scope, "space"),
    limit: (RECENT_LIMITS as readonly number[]).includes(limit) ? limit : 10,
    journal: o.journal === true,
    ...((DISCOVERY_BLOCKS as readonly unknown[]).includes(o.list) ? { list: o.list as DiscoveryBlock } : {}),
  };
}
export const recentAttribute = (raw: unknown) => {
  const c = recentConfig(raw);
  return JSON.stringify(c.list ? { list: c.list } : c);
};

// A shelf (a space shown as a library) or one of its books as navigation
// (#1980). A book is named by its page alone; without either it is the book
// the page itself is in. Displays: the contents as a list, or cards with covers.
export const LIBRARY_VIEWS = ["list", "covers"] as const;
export type LibraryNavConfig = { shelf?: string; book?: string; view: (typeof LIBRARY_VIEWS)[number] };
const uuid = (value: unknown) => (typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value.toLowerCase() : "");
export function libraryNavConfig(raw: unknown): LibraryNavConfig {
  const o = object(raw);
  const view = pick(LIBRARY_VIEWS, o.view, "list");
  const book = uuid(o.book),
    shelf = uuid(o.shelf);
  return book ? { book, view } : shelf ? { shelf, view } : { view };
}
export const libraryNavAttribute = (raw: unknown) => JSON.stringify(libraryNavConfig(raw));
// In a copy or an import: the copied book or shelf; others stay as they are.
export function remapLibraryNav(attrs: Record<string, string>, pages: ReadonlyMap<string, string>, spaces?: ReadonlyMap<string, string>) {
  if (!attrs["data-library-nav"]) return attrs;
  const { shelf, book, view } = libraryNavConfig(attrs["data-library-nav"]);
  attrs["data-library-nav"] = libraryNavAttribute({ view, book: book && (pages.get(book) ?? book), shelf: shelf && (spaces?.get(shelf) ?? shelf) });
  return attrs;
}

// The deepest heading level the table of contents lists (1–4, default 3).
export const tocLevel = (raw: unknown) => {
  const level = Number(raw);
  return level >= 1 && level <= 4 ? Math.floor(level) : 3;
};

// A status badge's colour: one of the option colours (lib/option-colors.ts).
export const STATUS_COLORS = PAGE_TAG_COLORS;
export const statusColor = (value: unknown): PageTagColor =>
  (PAGE_TAG_COLORS as readonly string[]).includes(value as string) ? (value as PageTagColor) : "gray";
export const statusText = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
