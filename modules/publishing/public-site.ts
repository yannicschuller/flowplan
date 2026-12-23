// The side bar of a publication (modules/publishing/ui/public-site-nav.tsx): the tree
// of its published pages – a published page with its sub-pages, or a
// published space – and the search over them (GET /api/share/<token>/search).
//
// Only what the publication serves: the tree is publicTree()'s pages (the
// same rules as every page of the link: password, end date, the instance's
// switch, pages the publisher could publish), the search reads the titles
// and document text of exactly those pages – nothing unpublished, no
// records, comments or files – and answers only for a publication (not a
// link with its own permissions, not a single record), behind its password
// like everything else. Requests are limited per link and per address
// (ipKey(): hashed, in memory only).
import { withoutFlowletData } from "@/modules/document-model/flowlet-copy";
import { cleanHtml } from "@/modules/document-model/document-server";
import { htmlText } from "@/modules/document-model/html-text";
import { footnoteTexts } from "@/modules/document-model/footnotes";
import { all } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { moduleOff, pageModule } from "@/modules/feature-modules/instance-modules";
import { publicTree } from "./publication";
import { recordScope } from "./record-share";
import type { Page } from "@/modules/shared/types";

export type SiteNode = { id: string; title: string; parentId: string | null };

// The tree's nodes in the order of the pages (by position): a page whose
// parent is not part of the publication sits at the top. Pure.
export function siteNodes(pages: Pick<Page, "id" | "title" | "parent_id">[], rootId: string): SiteNode[] {
  const ids = new Set(pages.map((p) => p.id));
  const nodes = pages.map((p) => ({ id: p.id, title: p.title, parentId: p.id !== rootId && p.parent_id && ids.has(p.parent_id) ? p.parent_id : null }));
  // The start page first among the tops.
  return [...nodes.filter((n) => n.id === rootId), ...nodes.filter((n) => n.id !== rootId)];
}
// The pages above `id` in the tree (nearest first): opened in the side bar
// so the current page shows. Pure.
export function siteAncestors(nodes: SiteNode[], id: string): string[] {
  const parent = new Map(nodes.map((n) => [n.id, n.parentId]));
  const out: string[] = [];
  for (let at = parent.get(id) ?? null; at && !out.includes(at); at = parent.get(at) ?? null) out.push(at);
  return out;
}
// Whether a publication shows the side bar: on (the publisher's setting)
// and more than one page.
export const showsSidebar = (site: { sidebar: boolean } | null | undefined, pages: number) => !!site?.sidebar && pages > 1;

// ---- Search ----

export const SEARCH_MAX_QUERY = 100;
export const SEARCH_MAX_RESULTS = 20;
// At most this many pages are searched, and this much text of each.
const MAX_PAGES = 2000;
const MAX_TEXT = 200_000;

// The visible text of a document's HTML: the app's own search text
// (modules/search/index-maintenance.ts documentText, built here from the same
// document-model parts: search is a peer of publishing), cut to a size.
// Shown only as React text.
export function documentText(html: string) {
  const part = html.slice(0, MAX_TEXT * 2);
  return [htmlText(part), ...footnoteTexts(part)].join(" ").slice(0, MAX_TEXT);
}
// Lower case without accents, one character for one, so positions match
// the text. Pure.
export function fold(text: string) {
  let out = "";
  for (const ch of text) {
    const f = ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    out += [...f].length === [...ch].length ? f : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out;
}
export type SearchSnippet = { before: string; match: string; after: string };
export type SearchHit = { id: string; title: string; snippet: SearchSnippet | null };

// The pages whose title and text hold every word of the query, titles
// first; a snippet around the first word in the text. Pure.
export function searchPages(pages: { id: string; title: string; text: string }[], query: string, max = SEARCH_MAX_RESULTS): SearchHit[] {
  const words = fold(query.slice(0, SEARCH_MAX_QUERY)).split(/\s+/).filter(Boolean);
  if (!words.length || words.join("").length < 2) return [];
  const hits: (SearchHit & { score: number; order: number })[] = [];
  pages.forEach((p, order) => {
    const title = fold(p.title),
      text = fold(p.text);
    if (!words.every((w) => title.includes(w) || text.includes(w))) return;
    const inTitle = words.filter((w) => title.includes(w)).length;
    const first = words.map((w) => ({ w, at: text.indexOf(w) })).find((x) => x.at >= 0);
    let snippet: SearchSnippet | null = null;
    if (first) {
      const chars = [...p.text];
      // Code points, as fold() keeps them.
      const at = Array.from(text.slice(0, first.at)).length;
      const len = [...first.w].length;
      const start = Math.max(0, at - 50),
        end = Math.min(chars.length, at + len + 90);
      snippet = {
        before: (start > 0 ? "…" : "") + chars.slice(start, at).join("").trimStart(),
        match: chars.slice(at, at + len).join(""),
        after: chars.slice(at + len, end).join("").trimEnd() + (end < chars.length ? "…" : ""),
      };
    }
    hits.push({ id: p.id, title: p.title, snippet, score: (title.includes(words.join(" ")) ? 4 : 0) + inTitle * 2, order });
  });
  return hits
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, max)
    .map(({ id, title, snippet }) => ({ id, title, snippet }));
}

// GET /api/share/<token>/search?q=: the publication's pages that match.
// Run inside withShareRequest() (the unlock cookie of a password).
// A record share that is hidden or protected counts as none here: the
// publication check below answers 404 for it.
function noRecordScope() {
  return null;
}

export async function publicationSearch(token: string, raw: string | null): Promise<{ results: SearchHit[] }> {
  const query = Array.from(raw ?? "", (c) => (c.charCodeAt(0) < 32 ? " " : c))
    .join("")
    .trim()
    .slice(0, SEARCH_MAX_QUERY);
  // A single shared record has no pages to search.
  if (await recordScope(token).catch(noRecordScope)) throw new HttpError(404, "Veröffentlichung nicht gefunden.");
  const tree = await publicTree(token);
  // Only publications; links with their own permissions have no side bar.
  if (tree.root.public_token !== token || !tree.site) throw new HttpError(404, "Veröffentlichung nicht gefunden.");
  if (query.length < 2) return { results: [] };
  const pages: Page[] = [];
  for (const p of tree.pages.slice(0, MAX_PAGES)) if (!(await moduleOff(pageModule(p)))) pages.push(p);
  const html = new Map<string, string>();
  for (let i = 0; i < pages.length; i += 500) {
    const part = pages.slice(i, i + 500).map((p) => p.id);
    for (const d of await all<{ page_id: string; html: string | null }>(
      `SELECT page_id,html FROM documents WHERE page_id IN (${part.map(() => "?").join(",")})`,
      ...part,
    ))
      // Without what a Flowlet handed over for the members' search (#1318).
      html.set(d.page_id, d.html?.includes("data-plugin=") ? await withoutFlowletData(cleanHtml(d.html)) : d.html || "");
  }
  return { results: searchPages(pages.map((p) => ({ id: p.id, title: p.title || "", text: documentText(html.get(p.id) || "") })), query) };
}
