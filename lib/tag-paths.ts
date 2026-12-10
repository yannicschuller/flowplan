// Hierarchical tags (#1045): a tag's name may be a path with "/" –
// "Health/Skin/Eczema". A tag counts as each of its ancestors ("Health",
// "Health/Skin"): a filter "has Health" (any_of, all_of, none_of on a
// property with the tags as options), #Health in the search and the tag
// view of "Health" find what carries "Health/Skin/Eczema" too. "is" (eq,
// neq) stays exact.
//
// A descendant is matched by its name: the ancestor's name, ignoring case,
// followed by "/" – in SQL `lower(tag) = ? OR lower(tag) LIKE ? || '/%'`
// (lib/database-query.ts, with % and _ escaped), here isTagWithin(). Both
// compare the stored names as they are; new names are written without
// spaces around "/" and without empty segments (tagPath()), so the two
// agree. Tags without "/" are unchanged. Pure, so the client and tests can
// use it.

export const TAG_SEPARATOR = "/";

// The segments of a path, each without surrounding space, empty ones
// left out ("Health / Skin/" → ["Health", "Skin"]).
export const tagSegments = (name: string) =>
  name
    .split(TAG_SEPARATOR)
    .map((s) => s.trim())
    .filter(Boolean);

// The form a new or renamed tag's name is stored in: "Health / Skin/" →
// "Health/Skin". A name without "/" stays as it is.
export const tagPath = (name: string) => (name.includes(TAG_SEPARATOR) ? tagSegments(name).join(TAG_SEPARATOR) : name);

// Case does not count (as lower() and toLowerCase() in the filters).
const low = (name: string) => name.toLowerCase();

// Whether `name` is `ancestor` itself or lies below it.
export function isTagWithin(name: string, ancestor: string): boolean {
  const a = low(ancestor);
  if (!a) return false;
  const n = low(name);
  return n === a || n.startsWith(a + TAG_SEPARATOR);
}

// Whether `name` lies below `ancestor` (not the tag itself).
export const isTagBelow = (name: string, ancestor: string) => isTagWithin(name, ancestor) && low(name) !== low(ancestor);

// The names of a tag's ancestors, the nearest last: "Health/Skin/Eczema" →
// ["Health", "Health/Skin"]. Prefixes of the stored name.
export function tagAncestors(name: string): string[] {
  const out: string[] = [];
  let at = name.indexOf(TAG_SEPARATOR);
  while (at > 0) {
    out.push(name.slice(0, at));
    at = name.indexOf(TAG_SEPARATOR, at + 1);
  }
  return out.filter((n) => n.trim() && !n.endsWith(TAG_SEPARATOR));
}

// The parent's name (null at the top).
export const tagParent = (name: string) => tagAncestors(name).at(-1) ?? null;

// The last segment ("Eczema").
export const tagLeaf = (name: string) => {
  const at = name.lastIndexOf(TAG_SEPARATOR);
  return at < 0 || at === name.length - 1 ? name : name.slice(at + 1);
};

// How deep a tag lies (0 at the top).
export const tagDepth = (name: string) => tagAncestors(name).length;

// What a chip shows: the name; from three levels the last two behind "…/"
// ("…/Skin/Eczema"). The full path goes into the chip's title.
export function tagLabel(name: string): string {
  const segments = name.split(TAG_SEPARATOR);
  return segments.length > 2 && segments.every((s) => s.trim()) ? `…/${segments.slice(-2).join(TAG_SEPARATOR)}` : name;
}

// Whether a name passes a "has" condition on `wanted` (one of them, or –
// `all` – each of them): the tag itself or one below it.
export const hasTagWithin = (names: readonly string[], wanted: string) => names.some((n) => isTagWithin(n, wanted));

// A SQL LIKE pattern for the names below `ancestor` (lower case, %, _ and
// the escape character escaped, ESCAPE '\'): `${pattern}` matches
// "<ancestor>/…".
export const likeEscape = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
export const belowPattern = (ancestor: string) => `${likeEscape(low(ancestor))}${TAG_SEPARATOR}%`;

// A tag's new name when `from` is renamed to `to`: the tag itself or one
// below it keeps its rest ("Health/Skin" → "Wellbeing" makes
// "Health/Skin/Eczema" "Wellbeing/Eczema"); null for others.
export function renamedTagPath(name: string, from: string, to: string): string | null {
  if (!isTagWithin(name, from)) return null;
  return to + name.slice(from.length);
}

type ScopedTag = { id: string; name: string; spaceId?: string | null };
// Whether two tags may relate (#136): workspace tags with every tag, a
// space's tags with the workspace's and those of the same space.
const related = (a: ScopedTag, b: ScopedTag) => !a.spaceId || !b.spaceId || a.spaceId === b.spaceId;

// The ids of `tag` and of the tags below it among `tags`.
export function tagIdsWithin<T extends ScopedTag>(tags: readonly T[], tag: T): string[] {
  return [tag.id, ...tags.filter((t) => t.id !== tag.id && isTagBelow(t.name, tag.name) && related(t, tag)).map((t) => t.id)];
}

// The ids of every tag a name names, with the tags below them (the search's
// #name, lib/page-properties.ts parseSearchTokens()).
export function tagIdsWithinName<T extends ScopedTag>(tags: readonly T[], name: string): string[] {
  return tags.filter((t) => isTagWithin(t.name, name)).map((t) => t.id);
}

// The tags as a tree, depth first: each tag after its parent, siblings in
// the given order. A missing ancestor ("Health" when only "Health/Skin"
// exists, a tag named so before #1045) is a node without a tag. Without
// any "/" the list is the tags in their order, all at depth 0.
export type TagTreeNode<T> = { key: string; name: string; label: string; depth: number; tag?: T; children: TagTreeNode<T>[] };
export function tagTree<T extends ScopedTag>(tags: readonly T[]): TagTreeNode<T>[] {
  const roots: TagTreeNode<T>[] = [];
  // The node of a path (folded), for the children; the first tag of a
  // name owns it (#136: one per space may share it).
  const byPath = new Map<string, TagTreeNode<T>>();
  const place = (name: string, tag?: T): TagTreeNode<T> => {
    const key = low(name);
    const known = byPath.get(key);
    if (known && (!tag || !known.tag)) {
      if (tag) {
        known.tag = tag;
        known.key = tag.id;
        known.name = tag.name;
      }
      return known;
    }
    const parent = tagParent(name);
    const siblings = parent ? place(parent).children : roots;
    const node: TagTreeNode<T> = { key: tag ? tag.id : `path:${key}`, name, label: parent ? tagLeaf(name) : name, depth: parent ? tagDepth(name) : 0, tag, children: [] };
    siblings.push(node);
    if (!known) byPath.set(key, node);
    return node;
  };
  for (const tag of tags) place(tag.name, tag);
  return roots;
}
// The tree as one list, depth first.
export function flatTagTree<T>(nodes: readonly TagTreeNode<T>[]): TagTreeNode<T>[] {
  return nodes.flatMap((n) => [n, ...flatTagTree(n.children)]);
}
// The ids of the tags in a node and below it.
export function treeTagIds<T extends { id: string }>(node: TagTreeNode<T>): string[] {
  return [...(node.tag ? [node.tag.id] : []), ...node.children.flatMap((c) => treeTagIds(c))];
}

// For each tag the ids it counts for: its own and those of its ancestors
// among `tags` (counts that include the tags below, each page once).
export function tagCredits<T extends ScopedTag>(tags: readonly T[]): Map<string, string[]> {
  const byName = new Map<string, T[]>();
  for (const t of tags) byName.set(low(t.name), [...(byName.get(low(t.name)) ?? []), t]);
  return new Map(
    tags.map((t) => [t.id, [t.id, ...tagAncestors(t.name).flatMap((a) => (byName.get(low(a)) ?? []).filter((x) => related(x, t)).map((x) => x.id))]]),
  );
}
