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
