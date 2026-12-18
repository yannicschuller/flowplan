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
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, or } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { favoritesTable } from "@/modules/platform/db-schema/favorites";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pageVisitsTable } from "@/modules/platform/db-schema/page-visits";
import { HttpError } from "@/modules/platform/http-error";
import { VersionedCache } from "@/modules/platform/cache-versions";
import { contentLocale } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { isGuest, memberRole, requireMember, withSteadyRights } from "@/modules/workspaces/permissions";
import { sidebarPages } from "@/modules/workspaces/bootstrap-pages";
import { visibleSpaces } from "@/modules/workspaces/space-order";
import { recordParents, type RecordParent } from "@/modules/databases/record-pages";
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
export const navigationSectionParams = z.object({ workspace: z.uuid(), name: z.enum(["recents", "favorites"]), cursor: z.string().max(2000).optional(), limit: limitParam });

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
// Rights read in one steady pass, as the bootstrap's: a grant ended by
// another process meanwhile reads again or answers 503, never a stale tree.
async function person(user: Identity, workspaceId: string): Promise<Person> {
  return await withSteadyRights(async () => await personOnce(user, workspaceId));
}
async function personOnce(user: Identity, workspaceId: string): Promise<Person> {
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

// A cursor of a list names how many entries were shown and a hash of their
// keys in order: while those stay as they were, the next page goes on
// exactly after them; once one of them moved, went or another came in
// between (a rename across them, a move, the trash, access taken away), the
// cursor is stale (409, code stale_cursor) and the list starts again from
// the first page – no entry is skipped or repeated without notice.
const listCursor = z.object({ v: z.literal(2), w: z.string(), of: z.string(), sort: z.enum(["tree", "title", "updated"]), at: z.number().int().min(0), h: z.string() });
type ListCursor = z.infer<typeof listCursor>;
// Recent pages go on after the last visit shown (newest first); a visit
// since the first page makes the cursor stale.
const recentsCursor = z.object({ v: z.literal(2), w: z.string(), of: z.literal("recents"), seen: z.number(), page: z.string(), top: z.number(), tied: z.number() });
const encodeCursor = (cursor: ListCursor | z.infer<typeof recentsCursor>) => Buffer.from(JSON.stringify(cursor)).toString("base64url");
function decodeCursor<T>(text: string, schema: z.ZodType<T>) {
  try {
    return schema.parse(JSON.parse(Buffer.from(text, "base64url").toString("utf8")));
  } catch {
    throw new HttpError(400, "Ungültiger Cursor.");
  }
}
export const STALE_CURSOR = "stale_cursor";
// The entries before the cursor changed: load the list from its first page.
export class StaleCursor extends HttpError {
  extra = { code: STALE_CURSOR } as const;
  constructor() {
    super(409, "Die Liste hat sich geändert. Bitte von vorn laden.");
  }
}
const keysHash = (items: readonly { key: string }[]) =>
  createHash("sha256")
    .update(items.map((item) => item.key).join("\n"))
    .digest("base64url")
    .slice(0, 22);
function listPage<T extends { key: string }>(list: readonly T[], cursorText: string | null | undefined, limit: number, of: Omit<ListCursor, "v" | "at" | "h">) {
  let from = 0;
  if (cursorText) {
    const cursor = decodeCursor(cursorText, listCursor);
    if (cursor.w !== of.w || cursor.of !== of.of || cursor.sort !== of.sort) throw new HttpError(400, "Ungültiger Cursor.");
    if (cursor.at > list.length || keysHash(list.slice(0, cursor.at)) !== cursor.h) throw new StaleCursor();
    from = cursor.at;
  }
  const items = list.slice(from, from + limit);
  const to = from + items.length;
  return { items, nextCursor: to < list.length ? encodeCursor({ v: 2, ...of, at: to, h: keysHash(list.slice(0, to)) }) : null };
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
  const items = await levelItems(await person(user, workspaceId), parent);
  if (!items) throw notFound();
  const list = sorted(items, sort);
  return { parent, ...listPage(list, options.cursor, options.limit || NAVIGATION_LIMIT, { w: workspaceId, of: parent, sort }), total: list.length };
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
// archived ones too, in the tree's order), a page at a time.
export async function navigationSection(user: Identity, workspaceId: string, name: NavigationSection, options: { cursor?: string | null; limit?: number } = {}) {
  await requireMember(user, workspaceId);
  const limit = options.limit || NAVIGATION_LIMIT;
  const who = await person(user, workspaceId);
  const { tree, at } = who;
  const shown = (i: number | undefined): i is number => i !== undefined && has(tree.listed, i) && !tree.stored[i].deleted_at && !tree.stored[i].template_draft;
  if (name === "favorites") {
    const favorites = (await orm.select({ page_id: favoritesTable.page_id }).from(favoritesTable).where(eq(favoritesTable.user_id, user.id))).map((f) => at.get(f.page_id)).filter(shown);
    const list = favorites.sort((a, b) => a - b).map((i) => pageRef(who, i));
    return { name, ...listPage(list, options.cursor, limit, { w: workspaceId, of: name, sort: "tree" }) };
  }
  let after: { seen: number; page: string; top: number; tied: number } | null = null;
  if (options.cursor) {
    const cursor = decodeCursor(options.cursor, recentsCursor);
    if (cursor.w !== workspaceId) throw new HttpError(400, "Ungültiger Cursor.");
    after = cursor;
  }
  // Visits of pages no longer read are skipped: read more of the history
  // until one more than `limit` remain (there is a next page) or it ends
  // (one row per visited page).
  const items: (PageRef & { seenAt: number })[] = [];
  for (let read = 200; ; read *= 4) {
    const visits = await visitsAfter(user, workspaceId, after, read);
    items.length = 0;
    for (const visit of visits) {
      const i = at.get(visit.pageId);
      if (!shown(i)) continue;
      items.push({ ...pageRef(who, i), seenAt: visit.seenAt });
      if (items.length > limit) break;
    }
    if (items.length > limit || visits.length < read) {
      // A visit since the first page (of a page shown or not) moved ahead of
      // the cursor: continuing would skip it. Checked after the read, so a
      // visit during it was read at its old place or is caught here.
      if (after) {
        const now = await visitsAtTop(user, workspaceId, after.top);
        if (now.newer || now.tied !== after.tied) throw new StaleCursor();
      }
      const page = items.slice(0, limit);
      const last = page.at(-1);
      if (!(items.length > limit && last)) return { name, items: page, nextCursor: null };
      // The newest visit when the list was first read, and how many share its time.
      const top = after ? after.top : (visits[0]?.seenAt ?? 0);
      const tied = after ? after.tied : (await visitsAtTop(user, workspaceId, top)).tied;
      return { name, items: page, nextCursor: encodeCursor({ v: 2, w: workspaceId, of: "recents", seen: last.seenAt, page: last.id, top, tied }) };
    }
  }
}
// Whether the person visited a page of the workspace (not in the trash) after
// `top`, and how many visits are at `top` itself.
async function visitsAtTop(user: Identity, workspaceId: string, top: number) {
  const pv = pageVisitsTable;
  const rows = await orm
    .select({ seen_at: pv.seen_at })
    .from(pv)
    .innerJoin(pagesTable, eq(pagesTable.id, pv.page_id))
    .where(and(eq(pv.user_id, user.id), eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at), gte(pv.seen_at, top)))
    .orderBy(desc(pv.seen_at))
    .limit(1000);
  return { newer: rows.some((r) => r.seen_at > top), tied: rows.filter((r) => r.seen_at === top).length };
}
// The person's visits of pages of the workspace, newest first, after a visit
// already shown (one row per visited page).
async function visitsAfter(user: Identity, workspaceId: string, after: { seen: number; page: string } | null, limit: number) {
  const pv = pageVisitsTable;
  return (
    await orm
      .select({ page_id: pv.page_id, seen_at: pv.seen_at })
      .from(pv)
      .innerJoin(pagesTable, eq(pagesTable.id, pv.page_id))
      .where(
        and(
          eq(pv.user_id, user.id),
          eq(pagesTable.workspace_id, workspaceId),
          isNull(pagesTable.deleted_at),
          after ? or(lt(pv.seen_at, after.seen), and(eq(pv.seen_at, after.seen), gt(pv.page_id, after.page))) : undefined,
        ),
      )
      .orderBy(desc(pv.seen_at), asc(pv.page_id))
      .limit(limit)
  ).map((v) => ({ pageId: v.page_id, seenAt: v.seen_at }));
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
