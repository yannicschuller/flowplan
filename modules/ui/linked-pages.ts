import { z } from "zod";

// Which pages a document's text already points to (#1283): the automatic
// sub-page list below a page or a record's content leaves those out with
// "Unterseiten-Liste: nur nicht verlinkte" (modules/shared/page-layout-prefs.ts).
// Read from the document's stored HTML, as the editor hands it on (at most
// once a second while typing) – the same HTML the backlinks read
// (modules/document-model/text-links.ts). Client-safe, imports only zod.
//
// Counts as pointing to a page:
// - a link, a page chip (mention, "[[…]]", a link card over the full width)
//   or a block link: an href with "#page=<id>" (also a full address of this
//   instance, ".../#page=<id>"), but not a record link ("#page=<db>&row=…"),
//   which points to the record;
// - a live embed of the page or one of its sections (data-page-embed="/#page=<id>");
// - an embedded whiteboard (data-whiteboard="<id>") and a linked view of a
//   database (data-linked-source="<id>");
// - the "Unterseiten" block without a tag filter (data-sub-pages): it lists
//   every sub-page in the text already (`all`).
export type LinkedPages = { ids: ReadonlySet<string>; all: boolean };
export const NOTHING_LINKED: LinkedPages = { ids: new Set(), all: false };

const PAGE_REF = /#page=([A-Za-z0-9_-]+)((?:&amp;|&)[^"'\s<>]*)?/g;
const BOARD = /data-whiteboard="([A-Za-z0-9_-]+)"/g;
const LINKED_VIEW = /data-linked-source="([A-Za-z0-9_-]+)"/g;
const SUB_PAGES_BLOCK = /data-sub-pages=("([^"]*)"|'([^']*)')/g;

const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

export function linkedPages(html: string | null | undefined): LinkedPages {
  const text = String(html || "");
  if (!text) return NOTHING_LINKED;
  const ids = new Set<string>();
  if (text.includes("#page="))
    for (const m of text.matchAll(PAGE_REF)) {
      const rest = m[2] ? unescape(m[2]) : "";
      if (/(?:^|&)row=/.test(rest)) continue;
      ids.add(m[1].toLowerCase());
    }
  if (text.includes("data-whiteboard=")) for (const m of text.matchAll(BOARD)) ids.add(m[1].toLowerCase());
  if (text.includes("data-linked-source=")) for (const m of text.matchAll(LINKED_VIEW)) ids.add(m[1].toLowerCase());
  let all = false;
  if (text.includes("data-sub-pages="))
    for (const m of text.matchAll(SUB_PAGES_BLOCK)) {
      try {
        // Every sub-page, unless the block lists only those with a tag.
        const config = z.looseObject({ tag: z.string() }).safeParse(JSON.parse(unescape(m[2] ?? m[3] ?? "{}")));
        if (!config.success || !config.data.tag.trim()) all = true;
      } catch {
        all = true;
      }
    }
  return { ids, all };
}

export const sameLinked = (a: LinkedPages, b: LinkedPages) =>
  a.all === b.all && a.ids.size === b.ids.size && [...a.ids].every((id) => b.ids.has(id));

// The sub-pages the automatic list shows for a choice: all of them, those
// the text does not point to, or none.
export function listedSubPages<T extends { id: string }>(
  children: readonly T[],
  pref: "all" | "unlinked" | "hide",
  linked: LinkedPages,
): T[] {
  if (pref === "hide") return [];
  if (pref === "all") return [...children];
  if (linked.all) return [];
  return children.filter((p) => !linked.ids.has(p.id.toLowerCase()));
}
