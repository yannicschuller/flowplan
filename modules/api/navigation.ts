// The page tree in pages (the navigation API): one level of the sidebar's
// tree at a time, the way from a page up to its space, the favourites and
// recent pages – for a client that does not load every page of a large
// workspace with the bootstrap.
//
// Parity by construction: the tree is the one the sidebar builds from the
// bootstrap (sidebarPages(), recordParents(), pageTreeIndex() and the
// sidebar's rules in modules/app-shell/ui/sidebar/use-space-tree.tsx: a level
// lists only pages of its tree's space, a database lists the records that
// have pages below them first, by title). Keys are the sidebar's:
// "space:<id>", "<page id>", "row:<database>:<record>".
//
// Kept per person while the bootstrap's page list is (its tag) and the
// readable records with pages below them stay the same, as positions into
// the workspace's shared stored pages (about nine bytes per page); record
// titles and the visible spaces are read per request.
import { z } from "zod";
import { eq, inArray } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { favoritesTable } from "@/modules/platform/db-schema/favorites";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { HttpError } from "@/modules/platform/http-error";
import { VersionedCache } from "@/modules/platform/cache-versions";
import { contentLocale } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { isGuest, memberRole, requireMember } from "@/modules/workspaces/permissions";
import { sidebarPages } from "@/modules/workspaces/bootstrap-pages";
import { visibleSpaces } from "@/modules/workspaces/space-order";
import { recordParents, type RecordParent } from "@/modules/databases/record-pages";
import { recentVisits } from "@/modules/document-model/page-activity";
import { pageTreeIndex } from "@/modules/shared/page-tree-index";
import type { Identity, Page } from "@/modules/shared/types";

export const NAVIGATION_LIMIT = 50;
export const NAVIGATION_LIMIT_MAX = 100;
export type NavigationSort = "tree" | "title" | "updated";
export type PageRef = {
  key: string;
  id: string;
  kind: Page["kind"];
  spaceId: string;
  // Where it sits in the tree; null: not in the tree (an archived favourite).
  parentKey: string | null;
  title: string;
  titleCipher?: string;
  icon: string;
  childCount: number;
  updatedAt: string;
  createdBy: string;
  journalDate?: string;
};
export type RecordRef = { key: string; kind: "record"; databaseId: string; rowId: string; parentKey: string; title: string; icon: string; childCount: number };
export type NavigationItem = PageRef | RecordRef;

// The query of GET /api/navigation and /api/navigation/section.
const limitParam = z.coerce.number().int().min(1).max(NAVIGATION_LIMIT_MAX).default(NAVIGATION_LIMIT);
export const navigationParams = z.object({
  workspace: z.uuid(),
  parent: z.string().min(1).max(200),
  sort: z.enum(["tree", "title", "updated"]).default("tree"),
  cursor: z.string().max(2000).optional(),
  limit: limitParam,
});
export const navigationSectionParams = z.object({ workspace: z.uuid(), name: z.enum(["recents", "favorites"]), limit: limitParam });

const NOT_FOUND = "Nicht gefunden.";
const notFound = () => new HttpError(404, NOT_FOUND);

// Where a page sits in the person's tree (per position in the stored list;
// 0: not in it).
const SPACE_TOP = 1,
  BELOW_PAGE = 2,
  BELOW_RECORD = 3;
type Tree = {
  // The stored list the positions point into.
  stored: readonly Page[];
  place: Uint8Array;
  // Children of the page at position i: children[start[i] .. start[i + 1]],
  // positions in the stored (tree) order.
  start: Uint32Array;
  children: Uint32Array;
  // Levels of spaces and records: key → positions.
  levels: Map<string, Uint32Array>;
  // The record keys below each database (only records with pages shown).
  recordKeys: Map<string, string[]>;
  // The pages the person reads (the bootstrap's list), one bit per position.
  listed: Uint8Array;
};

const store: typeof globalThis & { flowplanNavigationTrees?: VersionedCache<Tree>; flowplanStoredPositions?: WeakMap<readonly Page[], ReadonlyMap<string, number>> } = globalThis;
const trees = (store.flowplanNavigationTrees ??= new VersionedCache<Tree>(200));
// Shared by everyone: the place of each page in a workspace's stored list.
const positionsOf = (store.flowplanStoredPositions ??= new WeakMap());
function positions(stored: readonly Page[]) {
  let map = positionsOf.get(stored);
  if (!map) positionsOf.set(stored, (map = new Map(stored.map((p, i) => [p.id, i]))));
  return map;
}
const has = (bits: Uint8Array, i: number) => !!(bits[i >> 3] & (1 << (i & 7)));

function buildTree(stored: readonly Page[], pages: readonly Page[], records: readonly RecordParent[]): Tree {
  const at = positions(stored);
  const index = pageTreeIndex(pages, records);
  const place = new Uint8Array(stored.length);
  const listed = new Uint8Array(Math.ceil(stored.length / 8));
  for (const p of pages) {
    const i = at.get(p.id);
    if (i !== undefined) listed[i >> 3] |= 1 << (i & 7);
  }
  const rowKeysOf = new Map<string, string[]>();
  for (const r of records) {
    const key = `row:${r.pageId}:${r.rowId}`;
    if (index.has(key)) rowKeysOf.set(r.pageId, [...(rowKeysOf.get(r.pageId) || []), key]);
  }
  const levels = new Map<string, Uint32Array>();
  const recordKeys = new Map<string, string[]>();
  const pageChildren = new Map<number, number[]>();
  const sameSpace = (key: string, sid: string) => (index.get(key) || []).filter((p) => p.space_id === sid);
  const toPositions = (list: readonly Page[]) => list.map((p) => at.get(p.id)!);
  // From the top of each space down, as the sidebar renders: what no level
  // reaches is not in the tree.
  const stack: { list: Page[]; parent: string; how: number; sid: string }[] = [];
  for (const key of index.keys())
    if (key.startsWith("space:")) {
      const sid = key.slice("space:".length);
      const list = sameSpace(key, sid);
      levels.set(key, Uint32Array.from(toPositions(list)));
      stack.push({ list, parent: key, how: SPACE_TOP, sid });
    }
  while (stack.length) {
    const { list, how, sid } = stack.pop()!;
    for (const p of list) {
      const i = at.get(p.id)!;
      if (place[i]) continue;
      place[i] = how;
      if (p.kind === "database")
        for (const key of rowKeysOf.get(p.id) || []) {
          const below = sameSpace(key, sid);
          if (!below.length) continue;
          levels.set(key, Uint32Array.from(toPositions(below)));
          recordKeys.set(p.id, [...(recordKeys.get(p.id) || []), key]);
          stack.push({ list: below, parent: key, how: BELOW_RECORD, sid });
        }
      const kids = sameSpace(p.id, sid);
      if (kids.length) {
        pageChildren.set(i, toPositions(kids));
        stack.push({ list: kids, parent: p.id, how: BELOW_PAGE, sid });
      }
    }
  }
  const start = new Uint32Array(stored.length + 1);
  let total = 0;
  for (let i = 0; i < stored.length; i++) {
    start[i] = total;
    total += pageChildren.get(i)?.length || 0;
  }
  start[stored.length] = total;
  const children = new Uint32Array(total);
  for (const [i, list] of pageChildren) children.set(list, start[i]);
  return { stored, place, start, children, levels, recordKeys, listed };
}

// The person's tree in a workspace and what is read per request with it.
type Person = { tree: Tree; at: ReadonlyMap<string, number>; records: Map<string, RecordParent>; pages: readonly Page[]; workspaceId: string; user: Identity; guest: boolean };
async function person(user: Identity, workspaceId: string): Promise<Person> {
  const guest = await isGuest(user, workspaceId);
  const { pages, stored, tag } = await sidebarPages(user, workspaceId, guest);
  const readableRecords = await recordParents(user, pages);
  const version = tag && `${tag.version}|${readableRecords.map((r) => `${r.pageId}:${r.rowId}`).join(",")}`;
  let tree = tag && version ? trees.get(tag.key, version) : undefined;
  if (!tree || tree.stored !== stored) {
    tree = buildTree(stored, pages, readableRecords);
    if (tag && version) trees.set(tag.key, version, tree);
  }
  return { tree, at: positions(stored), records: new Map(readableRecords.map((r) => [`row:${r.pageId}:${r.rowId}`, r])), pages, workspaceId, user, guest };
}

function parentKeyOf(p: Page, how: number) {
  if (how === SPACE_TOP) return `space:${p.space_id}`;
  if (how === BELOW_RECORD) return `row:${p.parent_id}:${p.parent_row_id}`;
  if (how === BELOW_PAGE) return p.parent_id;
  return null;
}
// The encrypted title of a page of an end-to-end encrypted space (a stored
// column the Page type leaves out); `title` then holds a placeholder.
const cipherOf = z.object({ title_cipher: z.string().min(1) });
function pageRef(who: Person, i: number): PageRef {
  const { tree } = who;
  const p = tree.stored[i];
  const cipher = cipherOf.safeParse(p);
  return {
    key: p.id,
    id: p.id,
    kind: p.kind,
    spaceId: p.space_id,
    parentKey: parentKeyOf(p, tree.place[i]),
    title: p.title,
    ...(cipher.success && { titleCipher: cipher.data.title_cipher }),
    icon: p.icon || "",
    childCount: tree.place[i] ? tree.start[i + 1] - tree.start[i] + (tree.recordKeys.get(p.id)?.length || 0) : 0,
    updatedAt: p.updated_at,
    createdBy: p.created_by,
    ...(p.journal_date && { journalDate: p.journal_date }),
  };
}
function recordRef(who: Person, key: string): RecordRef {
  const r = who.records.get(key);
  const [, databaseId, rowId] = key.split(":");
  return { key, kind: "record", databaseId, rowId, parentKey: databaseId, title: r?.title || "", icon: r?.icon || "", childCount: who.tree.levels.get(key)?.length || 0 };
}
// The record branches of a database, as the sidebar orders them: by title.
function recordRefs(who: Person, databaseId: string) {
  const collator = new Intl.Collator(localeTag(contentLocale()));
  return (who.tree.recordKeys.get(databaseId) || []).map((key) => recordRef(who, key)).sort((a, b) => collator.compare(a.title, b.title));
}

async function spaceShown(who: Person, spaceId: string) {
  const spaces = await visibleSpaces(who.user, who.workspaceId, new Set(who.pages.map((p) => p.space_id)));
  return spaces.some((s) => s.id === spaceId && !s.deleted_at);
}

// The items of one level, in the tree's order; null: not a level of this
// person's tree.
async function levelItems(who: Person, parent: string): Promise<NavigationItem[] | null> {
  const { tree, at } = who;
  const refs = (list: ArrayLike<number>) => Array.from(list, (i) => pageRef(who, i));
  if (parent.startsWith("space:")) {
    const sid = parent.slice("space:".length);
    if (!sid || !(await spaceShown(who, sid))) return null;
    return refs(tree.levels.get(parent) || []);
  }
  if (parent.startsWith("row:")) {
    const level = tree.levels.get(parent);
    return level ? refs(level) : null;
  }
  const i = at.get(parent);
  if (i === undefined || !tree.place[i]) return null;
  const page = tree.stored[i];
  return [...(page.kind === "database" ? recordRefs(who, page.id) : []), ...refs(tree.children.subarray(tree.start[i], tree.start[i + 1]))];
}

const cursorSchema = z.object({ v: z.literal(1), w: z.string(), parent: z.string(), sort: z.enum(["tree", "title", "updated"]), after: z.string(), at: z.number().int().min(0) });
type Cursor = z.infer<typeof cursorSchema>;
const encodeCursor = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url");
function decodeCursor(text: string) {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(text, "base64url").toString("utf8")));
  } catch {
    throw new HttpError(400, "Ungültiger Cursor.");
  }
}

// Record branches first (by title, as the sidebar shows them), then the
// pages: in the tree's order, by title (the stored title: an encrypted
// title sorts by its placeholder) or most recently changed first.
function sorted(items: NavigationItem[], sort: NavigationSort) {
  if (sort === "tree") return items;
  const records = items.filter((item) => item.kind === "record");
  const pages = items.filter((item): item is PageRef => item.kind !== "record");
  const collator = new Intl.Collator(localeTag(contentLocale()));
  pages.sort(sort === "title" ? (a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id) : (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  return [...records, ...pages];
}

// GET /api/navigation: one level, a page of it at a time. Without the
// parent in the person's tree – absent, unreadable, of another workspace,
// in the trash, archived, a draft – the same 404.
export async function navigationChildren(
  user: Identity,
  workspaceId: string,
  parent: string,
  options: { sort?: NavigationSort; cursor?: string | null; limit?: number } = {},
) {
  await requireMember(user, workspaceId);
  const sort = options.sort || "tree";
  const limit = options.limit || NAVIGATION_LIMIT;
  const cursor = options.cursor ? decodeCursor(options.cursor) : null;
  if (cursor && (cursor.w !== workspaceId || cursor.parent !== parent || cursor.sort !== sort)) throw new HttpError(400, "Ungültiger Cursor.");
  const items = await levelItems(await person(user, workspaceId), parent);
  if (!items) throw notFound();
  const list = sorted(items, sort);
  let from = 0;
  if (cursor) {
    const found = list.findIndex((item) => item.key === cursor.after);
    from = found >= 0 ? found + 1 : Math.min(cursor.at, list.length);
  }
  const page = list.slice(from, from + limit);
  const last = page.at(-1);
  const more = from + page.length < list.length;
  return {
    parent,
    items: page,
    total: list.length,
    nextCursor: more && last ? encodeCursor({ v: 1, w: workspaceId, parent, sort, after: last.key, at: from + page.length - 1 }) : null,
  };
}

// GET /api/navigation/ancestors: the way from the space's top down to the
// page (records included), without the page itself.
export async function navigationAncestors(user: Identity, pageId: string) {
  const [row] = z.uuid().safeParse(pageId).success
    ? await orm.select({ workspace_id: pagesTable.workspace_id }).from(pagesTable).where(eq(pagesTable.id, pageId)).limit(1)
    : [];
  if (!row?.workspace_id || !(await memberRole(user, row.workspace_id))) throw notFound();
  const who = await person(user, row.workspace_id);
  const { tree, at } = who;
  const i = at.get(pageId);
  if (i === undefined || !tree.place[i] || !(await spaceShown(who, tree.stored[i].space_id))) throw notFound();
  const path: NavigationItem[] = [];
  for (let current = i, guard = 0; tree.place[current] !== SPACE_TOP && guard < tree.stored.length; guard++) {
    const p = tree.stored[current];
    if (tree.place[current] === BELOW_RECORD) path.push(recordRef(who, `row:${p.parent_id}:${p.parent_row_id}`));
    current = at.get(p.parent_id!)!;
    path.push(pageRef(who, current));
  }
  return { page: pageRef(who, i), spaceId: tree.stored[i].space_id, ancestors: path.reverse() };
}

export type NavigationSection = "recents" | "favorites";
// GET /api/navigation/section: the person's recently visited pages (only
// what they still read) or their favourites (as the sidebar lists them:
// archived ones too, in the tree's order).
export async function navigationSection(user: Identity, workspaceId: string, name: NavigationSection, limit = NAVIGATION_LIMIT) {
  await requireMember(user, workspaceId);
  const who = await person(user, workspaceId);
  const { tree, at } = who;
  const shown = (i: number | undefined): i is number => i !== undefined && has(tree.listed, i) && !tree.stored[i].deleted_at && !tree.stored[i].template_draft;
  if (name === "favorites") {
    const favorites = (await orm.select({ page_id: favoritesTable.page_id }).from(favoritesTable).where(eq(favoritesTable.user_id, user.id))).map((f) => at.get(f.page_id)).filter(shown);
    return { name, items: favorites.sort((a, b) => a - b).slice(0, limit).map((i) => pageRef(who, i)) };
  }
  // Visits of pages no longer read are skipped: read more of the history
  // until `limit` remain or it ends (one row per visited page).
  const items: (PageRef & { seenAt: number })[] = [];
  for (let read = 200; ; read *= 4) {
    const visits = await recentVisits(user, workspaceId, read);
    items.length = 0;
    for (const visit of visits) {
      const i = at.get(visit.pageId);
      if (!shown(i)) continue;
      items.push({ ...pageRef(who, i), seenAt: visit.seenAt });
      if (items.length >= limit) break;
    }
    if (items.length >= limit || visits.length < read) return { name, items };
  }
}

// For GET /api/link-targets?include=summary: the title, space and place in
// the tree of the pages among `targets` (already checked by linkTargets():
// readable, no PIN); records and pages not in the person's list stay as
// they are.
export type PageSummary = { title: string; titleCipher?: string; spaceId: string; parentKey: string | null };
export async function withSummaries<T extends object>(user: Identity, targets: Record<string, T>) {
  const ids = Object.keys(targets).filter((key) => !key.includes(":"));
  const summaries = new Map<string, PageSummary>();
  const rows = ids.length ? await orm.select({ id: pagesTable.id, workspace_id: pagesTable.workspace_id }).from(pagesTable).where(inArray(pagesTable.id, ids)) : [];
  for (const workspaceId of new Set(rows.map((r) => r.workspace_id).filter((w): w is string => !!w))) {
    if (!(await memberRole(user, workspaceId))) continue;
    const who = await person(user, workspaceId);
    for (const r of rows) {
      const i = r.workspace_id === workspaceId ? who.at.get(r.id) : undefined;
      if (i === undefined || !has(who.tree.listed, i)) continue;
      const ref = pageRef(who, i);
      summaries.set(r.id, { title: ref.title, ...(ref.titleCipher && { titleCipher: ref.titleCipher }), spaceId: ref.spaceId, parentKey: ref.parentKey });
    }
  }
  return Object.fromEntries(Object.entries(targets).map(([key, target]) => [key, { ...target, ...summaries.get(key) }]));
}

// Tests and measurements: the bytes a kept tree holds of its own (the
// stored pages and their positions are shared by everyone).
export const navigationTreeBytes = (tree: Tree) =>
  tree.place.byteLength + tree.start.byteLength + tree.children.byteLength + tree.listed.byteLength + [...tree.levels.values()].reduce((n, l) => n + l.byteLength, 0);
export async function navigationTreeOf(user: Identity, workspaceId: string) {
  return (await person(user, workspaceId)).tree;
}
