// Which pages a document's text already points to (#1283): the automatic
// sub-page list below a page or a record's content leaves those out with
// "Unterseiten-Liste: nur nicht verlinkte" (lib/page-layout-prefs.ts).
// Read from the document's stored HTML, as the editor hands it on (at most
// once a second while typing) – the same HTML the backlinks read
// (lib/text-links.ts). Client-safe, no imports.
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
// The records of such record links are kept apart (`rows`), for the linked
// records listed with the sub-pages (#2013, lib/linked-sub-pages.ts).
// `lists`: "Verlinkt von" ("backlinks") and "Nicht verlinkte Erwähnungen"
// ("mentions") as blocks in the text (#2011, lib/page-blocks.ts); the panel
// below the page or record does not repeat them.
export type LinkedPages = { ids: ReadonlySet<string>; rows: ReadonlySet<string>; all: boolean; lists: ReadonlySet<string> };
export const NOTHING_LINKED: LinkedPages = { ids: new Set(), rows: new Set(), all: false, lists: new Set() };

const PAGE_REF = /#page=([A-Za-z0-9_-]+)((?:&amp;|&)[^"'\s<>]*)?/g;
const BOARD = /data-whiteboard="([A-Za-z0-9_-]+)"/g;
const LINKED_VIEW = /data-linked-source="([A-Za-z0-9_-]+)"/g;
const SUB_PAGES_BLOCK = /data-sub-pages=("([^"]*)"|'([^']*)')/g;

const LIST_BLOCK = /data-recent-pages=["'][^"'>]*?(?:&quot;|")list(?:&quot;|"):(?:&quot;|")(backlinks|mentions)(?:&quot;|")/g;

const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

export function linkedPages(html: string | null | undefined): LinkedPages {
  const text = String(html || "");
  if (!text) return NOTHING_LINKED;
  const ids = new Set<string>(),
    rows = new Set<string>();
  if (text.includes("#page="))
    for (const m of text.matchAll(PAGE_REF)) {
      const rest = m[2] ? unescape(m[2]) : "";
      const row = /(?:^|&)row=([^&]*)/.exec(rest);
      if (row) {
        rows.add(row[1].toLowerCase());
        continue;
      }
      ids.add(m[1].toLowerCase());
    }
  if (text.includes("data-whiteboard=")) for (const m of text.matchAll(BOARD)) ids.add(m[1].toLowerCase());
  if (text.includes("data-linked-source=")) for (const m of text.matchAll(LINKED_VIEW)) ids.add(m[1].toLowerCase());
  let all = false;
  if (text.includes("data-sub-pages="))
    for (const m of text.matchAll(SUB_PAGES_BLOCK)) {
      try {
        const config = JSON.parse(unescape(m[2] ?? m[3] ?? "{}")) as { tag?: unknown };
        if (!(typeof config?.tag === "string" && config.tag.trim())) all = true;
      } catch {
        all = true;
      }
    }
  const lists = new Set<string>();
  if (text.includes("data-recent-pages=")) for (const m of text.matchAll(LIST_BLOCK)) lists.add(m[1]);
  return { ids, rows, all, lists };
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));
export const sameLinked = (a: LinkedPages, b: LinkedPages) => a.all === b.all && sameSet(a.ids, b.ids) && sameSet(a.rows, b.rows) && sameSet(a.lists, b.lists);

// The sub-pages the automatic list shows for a choice: all of them, those
// the text does not point to, or none.
export function listedSubPages<T extends { id: string }>(
  children: readonly T[],
  pref: "all" | "unlinked" | "hide",
  linked: Pick<LinkedPages, "ids" | "all">,
): T[] {
  if (pref === "hide") return [];
  if (pref === "all") return [...children];
  if (linked.all) return [];
  return children.filter((p) => !linked.ids.has(p.id.toLowerCase()));
}
