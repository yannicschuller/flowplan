import { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";

// Sub-spaces (#818): spaces inside a space, shared by the server
// (modules/workspaces/subspaces.ts) and the browser (sidebar, breadcrumb, overview page).
// Pure – no database, browser or Node APIs.
//
// A sub-space is a row of `spaces` with a parent_id. It sits at most
// SUBSPACE_DEPTH levels below a top-level space. Its access either follows
// the parent's (visibility "team") or is its own (visibility "private":
// the owner and the people and groups given rights on it).

export const SUBSPACE_DEPTH = 3;

export const OVERVIEWS = ["wiki", "cards", "list", "page"] as const;
export type Overview = (typeof OVERVIEWS)[number];
export const overviewOf = (value: string | null | undefined): Overview => (OVERVIEWS.find((entry) => entry === value) ?? "wiki");

export type TreeSpace = { id: string; parent_id?: string | null; deleted_at?: string | null };

// The spaces `space` sits in, nearest first, as far as `spaces` knows them
// (a parent someone cannot see is not in their list). Loops end.
export function spaceAncestors<S extends TreeSpace>(spaces: readonly S[], space: TreeSpace): S[] {
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const out: S[] = [];
  const seen = new Set([space.id]);
  for (let parent = space.parent_id ? byId.get(space.parent_id) : undefined; parent && !seen.has(parent.id); parent = parent.parent_id ? byId.get(parent.parent_id) : undefined) {
    seen.add(parent.id);
    out.push(parent);
  }
  return out;
}

// The sub-spaces directly in `parentId`, in the order of `spaces`.
export const childSpaces = <S extends TreeSpace>(spaces: readonly S[], parentId: string): S[] => spaces.filter((s) => s.parent_id === parentId && !s.deleted_at);

function* descendantLevels<S extends TreeSpace>(spaces: readonly S[], parentId: string) {
  const seen = new Set([parentId]);
  let parents = new Set([parentId]);
  for (;;) {
    const next = spaces.filter((s) => s.parent_id && parents.has(s.parent_id) && !seen.has(s.id));
    if (!next.length) return;
    yield next;
    parents = new Set(next.map((s) => s.id));
    for (const id of parents) seen.add(id);
  }
}

// Every sub-space below `parentId` (children before grandchildren).
export function spaceDescendants<S extends TreeSpace>(spaces: readonly S[], parentId: string): S[] {
  const out: S[] = [];
  for (const level of descendantLevels(spaces, parentId)) out.push(...level);
  return out;
}

// The spaces shown at the top of the sidebar: those whose parent is not in
// the list (a top-level space, or a sub-space someone sees without seeing
// the space it sits in).
export function rootSpaces<S extends TreeSpace>(spaces: readonly S[]): S[] {
  const shown = new Set(spaces.filter((s) => !s.deleted_at).map((s) => s.id));
  return spaces.filter((s) => !s.parent_id || !shown.has(s.parent_id));
}

// How many levels of sub-spaces lie below `space` (0: none).
export function subtreeHeight(spaces: readonly TreeSpace[], spaceId: string): number {
  let height = 0;
  for (const _level of descendantLevels(spaces, spaceId)) height++;
  return height;
}

// The pinned pages of a sub-space's overview (spaces.pinned, JSON ids).
const storedOverview = z.transform((raw) => {
  let value = raw;
  const text = z.string().safeParse(raw);
  if (text.success) {
    try {
      value = JSON.parse(text.data);
    } catch {
      return null;
    }
  }
  return value;
});
const pageId = z.string();
export function pinnedIds(raw: z.input<typeof storedOverview>): string[] {
  const value = storedOverview.parse(raw);
  if (!Array.isArray(value)) return [];
  const ids = value.filter((x): x is string => pageId.safeParse(x).success);
  return [...new Set(ids)].slice(0, 24);
}

// The address of a sub-space's overview page.
export const SUBSPACE_HASH = "space/";
export const subspaceHash = (id: string) => `${SUBSPACE_HASH}${id}`;
export function parseSubspaceHash(hash: string): string | null {
  const value = hash.replace(/^#/, "");
  if (!value.startsWith(SUBSPACE_HASH)) return null;
  const id = value.slice(SUBSPACE_HASH.length);
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

// The "Liste" overview: its pages sorted by a column.
export type ListSort = "title" | "updated" | "created";
export function sortOverviewPages<P extends { title: string; updated_at?: string | null; created_at?: string | null }>(pages: readonly P[], sort: ListSort, descending: boolean): P[] {
  const key = (p: P) => (sort === "title" ? p.title.toLocaleLowerCase() : sort === "updated" ? p.updated_at || "" : p.created_at || "");
  const sorted = [...pages].sort((a, b) => {
    const x = key(a),
      y = key(b);
    return sort === "title" ? x.localeCompare(y) : x < y ? -1 : x > y ? 1 : 0;
  });
  return descending ? sorted.reverse() : sorted;
}

// ---- The wiki home (#858) ----
//
// Its own pages (the top-level pages of the sub-space) are always listed –
// the pinned ones above, every other one under "Seiten", in tree order.
// "Zuletzt geändert" (in the sub-space and below) is a view of its own: a
// page changed lately stays in the list of pages as well.
export function wikiLists<P extends { id: string; title: string; updated_at?: string | null; created_at?: string | null; journal_date?: string | null }>(
  own: readonly P[],
  inside: readonly P[],
  pinned: readonly string[],
  recentCount = 5,
) {
  const pinnedSet = new Set(pinned);
  return {
    pages: own.filter((p) => !pinnedSet.has(p.id)),
    recent: sortOverviewPages(
      inside.filter((p) => !p.journal_date),
      "updated",
      true,
    ).slice(0, recentCount),
  };
}

// ---- The symbol of a sub-space (#858) ----
//
// A sub-space shows the folder until its settings give it a symbol of its
// own (DEFAULT_SPACE_ICON in modules/workspaces/space-appearance.ts is "folder") or a
// colour.
export function hasOwnSpaceIcon(space: { icon?: string | null; icon_color?: string | null }): boolean {
  return (!!space.icon && space.icon !== "folder") || (!!space.icon_color && space.icon_color !== "none");
}

// ---- What the cards show (#858) ----
//
// Per sub-space (spaces.card_fields, JSON; null: the default): the page's
// tags as chips, a date (changed or created) and up to two page
// properties (modules/document-model/page-properties.ts) – a text one reads as the card's
// description.
export const CARD_DATES = ["", "updated", "created"] as const;
export type CardDate = (typeof CARD_DATES)[number];
export type CardFields = { tags: boolean; date: CardDate; properties: string[] };
export const MAX_CARD_PROPERTIES = 2;
export const DEFAULT_CARD_FIELDS: CardFields = { tags: true, date: "updated", properties: [] };
const showTags = z.boolean();
const propertyId = z.string().regex(/^[0-9a-f-]{36}$/i);
export function cardFieldsOf(raw: z.input<typeof storedOverview>): CardFields {
  const value = storedOverview.parse(raw);
  if (!z.util.isObject(value)) return { ...DEFAULT_CARD_FIELDS };
  return {
    tags: showTags.safeParse(value.tags).data ?? DEFAULT_CARD_FIELDS.tags,
    date: isOneOf(CARD_DATES, value.date) ? value.date : DEFAULT_CARD_FIELDS.date,
    properties: Array.isArray(value.properties)
      ? [...new Set(value.properties.filter((x): x is string => propertyId.safeParse(x).success))].slice(0, MAX_CARD_PROPERTIES)
      : [],
  };
}
// The date a card shows, as stored, or null.
export function cardDate(page: { updated_at?: string | null; created_at?: string | null }, fields: CardFields): string | null {
  return fields.date === "updated" ? page.updated_at || null : fields.date === "created" ? page.created_at || null : null;
}
