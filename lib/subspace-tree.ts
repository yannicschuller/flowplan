// Sub-spaces (#818): spaces inside a space, shared by the server
// (lib/subspaces.ts) and the browser (sidebar, breadcrumb, overview page).
// Pure – no database, browser or Node APIs.
//
// A sub-space is a row of `spaces` with a parent_id. It sits at most
// SUBSPACE_DEPTH levels below a top-level space. Its access either follows
// the parent's (visibility "team") or is its own (visibility "private":
// the owner and the people and groups given rights on it).

export const SUBSPACE_DEPTH = 3;

export const OVERVIEWS = ["wiki", "cards", "list", "page"] as const;
export type Overview = (typeof OVERVIEWS)[number];
export const overviewOf = (value: unknown): Overview => (OVERVIEWS.includes(value as Overview) ? (value as Overview) : "wiki");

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

// The spaces as the sidebar lists them: each with its sub-spaces right after
// it. One whose parent is not in the list stands at the top level.
export function inTreeOrder<S extends TreeSpace>(spaces: readonly S[]): S[] {
  const out = new Set<S>();
  const add = (space: S) => {
    if (out.has(space)) return;
    out.add(space);
    for (const child of childSpaces(spaces, space.id)) add(child);
  };
  for (const root of rootSpaces(spaces)) add(root);
  // Parents in a loop have no root; they are not lost.
  for (const space of spaces) add(space);
  return [...out];
}

// The space whose settings say who sees `space`: itself with own access or
// at the top level, else the nearest one above that is one of the two.
export function accessSpace<S extends TreeSpace & { visibility?: string }>(spaces: readonly S[], space: S): S {
  if (space.visibility === "private") return space;
  const above = spaceAncestors(spaces, space);
  return above.find((s) => s.visibility === "private") ?? above[above.length - 1] ?? space;
}

// Every sub-space below `parentId` (children before grandchildren).
export function spaceDescendants<S extends TreeSpace>(spaces: readonly S[], parentId: string): S[] {
  const out: S[] = [];
  const seen = new Set([parentId]);
  for (let level = [parentId]; level.length; ) {
    const next = spaces.filter((s) => s.parent_id && level.includes(s.parent_id) && !seen.has(s.id));
    for (const s of next) seen.add(s.id);
    out.push(...next);
    level = next.map((s) => s.id);
  }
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
  const seen = new Set([spaceId]);
  for (let level = [spaceId]; ; height++) {
    const next = spaces.filter((s) => s.parent_id && level.includes(s.parent_id) && !seen.has(s.id)).map((s) => s.id);
    if (!next.length) return height;
    for (const id of next) seen.add(id);
    level = next;
  }
}

// The pinned pages of a sub-space's overview (spaces.pinned, JSON ids).
export function pinnedIds(raw: unknown): string[] {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(value) ? [...new Set(value.filter((x): x is string => typeof x === "string"))].slice(0, 24) : [];
  } catch {
    return [];
  }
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
): { pages: P[]; recent: P[] } {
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
// own (DEFAULT_SPACE_ICON in lib/space-appearance.ts is "folder") or a
// colour.
export function hasOwnSpaceIcon(space: { icon?: string | null; icon_color?: string | null }): boolean {
  return (!!space.icon && space.icon !== "folder") || (!!space.icon_color && space.icon_color !== "none");
}

// ---- What the cards show (#858) ----
//
// Per sub-space (spaces.card_fields, JSON; null: the default): the page's
// tags as chips, a date (changed or created) and up to two page
// properties (lib/page-properties.ts) – a text one reads as the card's
// description.
export const CARD_DATES = ["", "updated", "created"] as const;
export type CardDate = (typeof CARD_DATES)[number];
export type CardFields = { tags: boolean; date: CardDate; properties: string[] };
export const MAX_CARD_PROPERTIES = 2;
export const DEFAULT_CARD_FIELDS: CardFields = { tags: true, date: "updated", properties: [] };
export function cardFieldsOf(raw: unknown): CardFields {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ...DEFAULT_CARD_FIELDS };
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_CARD_FIELDS };
  const v = value as Record<string, unknown>;
  return {
    tags: typeof v.tags === "boolean" ? v.tags : DEFAULT_CARD_FIELDS.tags,
    date: CARD_DATES.includes(v.date as CardDate) ? (v.date as CardDate) : DEFAULT_CARD_FIELDS.date,
    properties: Array.isArray(v.properties)
      ? [...new Set(v.properties.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)))].slice(0, MAX_CARD_PROPERTIES)
      : [],
  };
}
// The date a card shows, as stored, or null.
export function cardDate(page: { updated_at?: string | null; created_at?: string | null }, fields: CardFields): string | null {
  return fields.date === "updated" ? page.updated_at || null : fields.date === "created" ? page.created_at || null : null;
}
