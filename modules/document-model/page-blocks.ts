// Knowledge-base blocks (#807): the table of contents, the sub-page list,
// "recently updated" and the inline status badge. Their settings as they
// are stored in the document's HTML, cleaned the same way on the server
// (modules/document-model/document-server.ts) and in the browser. Client-safe.
//
//   <div data-toc-block="3"></div>              headings down to level 3
//   <div data-sub-pages='{"depth":2,…}'></div>  this page's sub-pages
//   <div data-recent-pages='{"scope":…}'></div> recently updated pages
//   <span data-status-badge="green">Done</span> an inline status badge
//
// The lists are worked out for whoever reads the page (modules/document-model/page-blocks-server.ts);
// the stored HTML holds none of them.
import { z } from "zod";
import { PAGE_TAG_COLORS, type PageTagColor } from "./page-properties";

export const SUB_PAGE_SORTS = ["tree", "title", "updated"] as const;
export type SubPagesConfig = { depth: 1 | 2 | 3; sort: (typeof SUB_PAGE_SORTS)[number]; tag: string };
export const RECENT_SCOPES = ["space", "workspace"] as const;
export const RECENT_LIMITS = [5, 10, 20, 50] as const;
export type RecentConfig = { scope: (typeof RECENT_SCOPES)[number]; limit: number; journal: boolean };

const blockSettings = z.transform((raw) => {
  if (z.util.isObject(raw)) return raw;
  if (Array.isArray(raw)) return {};
  try {
    const value: z.JSONType = JSON.parse(String(raw || "{}"));
    return z.util.isObject(value) ? value : {};
  } catch {
    return {};
  }
});
const tagText = z.string().catch("");
const pick = <T extends string | number, V>(values: readonly T[], value: V, fallback: T): T => values.find((entry) => Object.is(entry, value)) ?? fallback;

export function subPagesConfig(raw: z.input<typeof blockSettings>): SubPagesConfig {
  const o = blockSettings.parse(raw);
  const depth = Number(o.depth);
  return {
    depth: depth === 2 || depth === 3 ? depth : 1,
    sort: pick(SUB_PAGE_SORTS, o.sort, "tree"),
    tag: tagText.parse(o.tag).trim().slice(0, 100),
  };
}
export const subPagesAttribute = (raw: z.input<typeof blockSettings>) => {
  const c = subPagesConfig(raw);
  return JSON.stringify(c.tag ? c : { depth: c.depth, sort: c.sort });
};

export function recentConfig(raw: z.input<typeof blockSettings>): RecentConfig {
  const o = blockSettings.parse(raw);
  const limit = Number(o.limit);
  return {
    scope: pick(RECENT_SCOPES, o.scope, "space"),
    limit: pick(RECENT_LIMITS, limit, 10),
    journal: o.journal === true,
  };
}
export const recentAttribute = (raw: z.input<typeof blockSettings>) => JSON.stringify(recentConfig(raw));

// The deepest heading level the table of contents lists (1–4, default 3).
export const tocLevel = (raw: string | number | null | undefined) => {
  const level = Number(raw);
  return level >= 1 && level <= 4 ? Math.floor(level) : 3;
};

// A status badge's colour: one of the option colours (modules/database-model/option-colors.ts).
export const STATUS_COLORS = PAGE_TAG_COLORS;
export const statusColor = (value: string | null | undefined): PageTagColor =>
  PAGE_TAG_COLORS.find((entry) => entry === value) ?? "gray";
export const statusText = (value: string | null | undefined) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
