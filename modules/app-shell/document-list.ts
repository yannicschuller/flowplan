// The document list (#1010, modules/app-shell/ui/document-list.tsx): an optional
// column between the sidebar's tree and the page that lists the pages of
// one place – a space, or a page with sub-pages – chosen in the tree. The
// tree says where to look, the list what is there; opening a page from the
// list keeps the list where it is.
//
// Pure functions over the pages the person sees (the bootstrap's, with
// their shown titles): the same levels as the tree (archived pages,
// journal days, synced blocks, template drafts and pages below a record
// stay out; a page whose parent is not visible sits at the top of its
// space). Records of a database are not pages here: a database shows as
// one entry. Tested in tests/document-list.test.ts.
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";

export type DocPlace = { kind: "space" | "page"; id: string };
export type DocListSortBy = "updated" | "title";
export type DocListSort = { by: DocListSortBy; dir: "asc" | "desc" };
export type DocListPrefs = DocListSort & { deep: boolean };
export const DOCLIST_DEFAULT_PREFS: DocListPrefs = { by: "updated", dir: "desc", deep: false };

export type DocListPage = {
  id: string;
  space_id: string;
  parent_id: string | null;
  parent_row_id?: string | null;
  title: string;
  kind: string;
  position: number;
  updated_at?: string | null;
  deleted_at?: string | null;
  archived_at?: string | null;
  journal_date?: string | null;
  synced?: number;
  template_draft?: string | null;
};
export type DocListEntry<P extends DocListPage = DocListPage> = {
  page: P;
  // The titles between the place and the page (the place itself not
  // included): empty for the place's direct children.
  path: string[];
};

// No page is deeper than this below its place (the tree's own limit).
const MAX_DEPTH = 64;
// At most this many entries (a place with sub-pages of thousands of pages
// still opens at once).
export const DOCLIST_MAX_ENTRIES = 2000;

// The children per parent ("space:<id>" for the top of a space), in the
// tree's order: by position, then as given.
export function docListIndex<P extends DocListPage>(pages: readonly P[]): Map<string, P[]> {
  const listed = pages.filter((p) => !p.deleted_at && !p.archived_at && !p.journal_date && !p.synced && !p.template_draft);
  const ids = new Set(listed.map((p) => p.id));
  const index = new Map<string, P[]>();
  for (const p of [...listed].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) {
    // Below a record (#231): not a page of this list.
    if (p.parent_id && ids.has(p.parent_id) && p.parent_row_id) continue;
    const key = p.parent_id && ids.has(p.parent_id) ? p.parent_id : `space:${p.space_id}`;
    const list = index.get(key);
    if (list) list.push(p);
    else index.set(key, [p]);
  }
  return index;
}

const keyOf = (place: DocPlace) => (place.kind === "space" ? `space:${place.id}` : place.id);

// Whether a page has sub-pages the list would show (a click on it in the
// tree makes it the list's place).
export const hasListedChildren = (index: Map<string, DocListPage[]>, pageId: string) => (index.get(pageId)?.length ?? 0) > 0;

// The pages of a place: its direct children, or with `deep` every page
// below it (in the tree's order, each with the titles above it).
export function placeEntries<P extends DocListPage>(index: Map<string, P[]>, place: DocPlace, deep: boolean): DocListEntry<P>[] {
  const out: DocListEntry<P>[] = [];
  const seen = new Set<string>();
  const walk = (key: string, path: string[]) => {
    if (path.length > MAX_DEPTH) return;
    for (const page of index.get(key) || []) {
      if (out.length >= DOCLIST_MAX_ENTRIES) return;
      if (seen.has(page.id)) continue;
      seen.add(page.id);
      out.push({ page, path });
      if (deep) walk(page.id, [...path, page.title]);
    }
  };
  walk(keyOf(place), []);
  return out;
}

// Text folded for a search that ignores case and accents ("Ü" finds "u").
export function foldListText(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

// The entries whose title or preview contain every word of the filter.
export function filterEntries<P extends DocListPage>(
  entries: readonly DocListEntry<P>[],
  query: string,
  previewOf: (id: string) => string | undefined,
): DocListEntry<P>[] {
  const words = foldListText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...entries];
  return entries.filter((entry) => {
    const text = foldListText(`${entry.page.title}\n${previewOf(entry.page.id) || ""}`);
    return words.every((word) => text.includes(word));
  });
}

// A stored time as milliseconds ("2026-12-09 10:00:00" is UTC).
export function updatedTime(value: string | null | undefined): number {
  if (!value) return 0;
  const time = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value.replace(" ", "T")}Z`);
  return Number.isFinite(time) ? time : 0;
}

// Sorted by title or by the last change, each way; ties by title, then in
// the tree's order.
export function sortEntries<P extends DocListPage>(entries: readonly DocListEntry<P>[], sort: DocListSort, locale = "de"): DocListEntry<P>[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base", numeric: true });
  const order = new Map(entries.map((e, i) => [e.page.id, i]));
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...entries].sort((a, b) => {
    const byTitle = collator.compare(a.page.title || "", b.page.title || "");
    const primary = sort.by === "title" ? byTitle : updatedTime(a.page.updated_at) - updatedTime(b.page.updated_at);
    if (primary) return sign * primary;
    return byTitle || order.get(a.page.id)! - order.get(b.page.id)!;
  });
}

// The settings kept on this device (sort and "with sub-pages"), read
// leniently.
export function docListPrefsOf(value: z.JSONType | undefined): DocListPrefs {
  let data = value;
  const text = z.string().safeParse(data);
  if (text.success) {
    try {
      data = JSON.parse(text.data);
    } catch {
      return { ...DOCLIST_DEFAULT_PREFS };
    }
  }
  const d = storedObject.safeParse(data).data;
  if (!d) return { ...DOCLIST_DEFAULT_PREFS };
  return {
    by: d.by === "title" ? "title" : "updated",
    dir: d.dir === "asc" ? "asc" : d.dir === "desc" ? "desc" : d.by === "title" ? "asc" : "desc",
    deep: d.deep === true,
  };
}

// The place as kept for this window ("space:<id>" or "page:<id>").
export function parsePlace(value: string | null | undefined): DocPlace | null {
  const match = /^(space|page):([0-9a-f-]{36})$/i.exec(value || "");
  return match ? { kind: match[1].toLowerCase() === "page" ? "page" : "space", id: match[2] } : null;
}
export const placeKey = (place: DocPlace) => `${place.kind}:${place.id}`;

// The place to show: the chosen one while it is still there, else the
// space of the open page (or the first space).
export function shownPlace(
  chosen: DocPlace | null,
  pages: readonly DocListPage[],
  spaces: readonly { id: string; deleted_at?: string | null }[],
  openPage: DocListPage | null | undefined,
): DocPlace | null {
  const liveSpace = (id: string) => spaces.some((s) => s.id === id && !s.deleted_at);
  if (chosen?.kind === "space" && liveSpace(chosen.id)) return chosen;
  if (chosen?.kind === "page" && pages.some((p) => p.id === chosen.id && !p.deleted_at && !p.archived_at && liveSpace(p.space_id))) return chosen;
  if (openPage && liveSpace(openPage.space_id)) return { kind: "space", id: openPage.space_id };
  const first = spaces.find((s) => !s.deleted_at);
  return first ? { kind: "space", id: first.id } : null;
}
