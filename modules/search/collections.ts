// Collections (issue #86): saved queries in the search language
// (modules/search/collection-query.ts) shown in the sidebar, whose results are worked
// out anew each time they are opened – pages and database records that
// match now, as the person opening it may read them.
//
// A collection belongs to the person who made it and is private; shared
// with the workspace, every member (not guests) sees it in the sidebar's
// "Geteilt" part. Its creator and the workspace's owners change and delete
// it, the others may duplicate it as their own. The results always follow
// the reader's own rights: pages and spaces they may read, no private
// records of others, no hidden properties, no journals behind a PIN, nothing
// in the trash. End-to-end encrypted spaces stay out (the server cannot read
// them); the results say so. Personal saved searches (before #86) became
// collections with schema 85 (modules/platform/db.ts); search.save and search.delete
// still work on them.
//
// Tables: collections (the queries; deleted_at while in the trash, for
// "Rückgängig", purged after COLLECTION_TRASH_DAYS) and collection_order (each
// person's order in the sidebar).
import type { CollectionInfo } from "@/modules/shared/collections-types";
export type { CollectionInfo } from "@/modules/shared/collections-types";
import { tagIdsWithinName } from "@/modules/shared/tag-paths";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, count, eq, getTableColumns, inArray, isNotNull, isNull, lt, max, ne, or, sql as q } from "drizzle-orm";
import { all, audit, id, one, lockFor } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { collectionOrderTable } from "@/modules/platform/db-schema/collection-order";
import { collectionsTable } from "@/modules/platform/db-schema/collections";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pageEditsTable } from "@/modules/platform/db-schema/page-edits";
import { pagePropertyValuesTable } from "@/modules/platform/db-schema/page-property-values";
import { pageTagLinksTable } from "@/modules/platform/db-schema/page-tag-links";
import { pageTagsTable } from "@/modules/platform/db-schema/page-tags";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { wordsMatch } from "@/modules/platform/search-store";
import { searchWords } from "./search-words";
import { refreshSearchIndex } from "./index-maintenance";
import { registerSearchPort } from "@/modules/platform/search-port";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { isGuest, memberRole, pageRole, requireMember, spaceRole } from "@/modules/workspaces/permissions";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { cellText } from "@/modules/shared/cell-text";
import { cellLabel, listsNames, type CellLabelContext } from "@/modules/database-model/cell-label";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { computedCells } from "@/modules/database-model/database";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { localeTag } from "@/modules/i18n/i18n";
import { relatedData } from "@/modules/database-model/related-data";
import { userClockHours } from "@/modules/notifications/user-clock";
import {
  conditions,
  dateRange,
  inDateRange,
  isRelativeDate,
  isGroup,
  itemTypeOf,
  normalizeQuery,
  parseQuery,
  possibleTypes,
  type Cond,
  type ItemType,
  type QueryNode,
} from "./collection-query";
import { PAGE_PROPERTY_TYPES, isComputedProperty, matchesPropertyFilter, propertyFilter, inScope, type PagePropertyDef, type PagePropertyType } from "@/modules/document-model/page-properties";
import { isTagField } from "@/modules/shared/tag-field";
import { foldName } from "@/modules/shared/fold-name";
import { workspaceProperties, workspaceTags } from "@/modules/documents/page-properties-server";
import type { Field, Identity, Page, Row as RecordRow, Space } from "@/modules/shared/types";
import { everyAsync, filterAsync, forEachAsync, mapAsync, someAsync } from "@/modules/shared/each-async";

export const MAX_COLLECTIONS = 100,
  MAX_SHARED_COLLECTIONS = 100,
  // Results of one collection per request (newest change first); further
  // ones with `offset` (#270).
  COLLECTION_RESULTS = 500,
  // At most this many in one request (`limit`), so a view that loaded
  // several pages can refresh them at once.
  COLLECTION_RESULTS_MAX = 5000,
  COLLECTION_TRASH_DAYS = 30;

export type CollectionItem = {
  pageId: string;
  rowId?: string;
  type: ItemType;
  title: string;
  icon: string;
  spaceId: string;
  // A record's database.
  database?: string;
  tags: string[];
  createdAt: string | null;
  updatedAt: string | null;
  createdBy: string | null;
  creatorName: string;
  // A journal's day.
  journalDate?: string;
  // The property values asked for (EvalOptions.values), as text.
  values?: Record<string, string>;
  // The same as people read them: dates and numbers in their language,
  // names instead of ids.
  shown?: Record<string, string>;
};
export type CollectionResults = {
  items: CollectionItem[];
  // All matches the reader may read (not only this page).
  total: number;
  // Where this page starts in the whole list.
  offset: number;
  // More matches follow this page; `nextOffset` fetches them.
  truncated: boolean;
  nextOffset: number | null;
  // Spaces the reader may read but the server cannot search.
  encryptedLeftOut: boolean;
};

type Row = { id: string; workspace_id: string; owner_id: string; name: string; icon: string; query: string; shared: number; deleted_at: number | null };

// ---- Reading ----

// `owner`: the reader is an owner of the workspace (not a guest).
async function canEditRow(user: Identity, c: Row, owner?: boolean) {
  if (owner === undefined) owner = (await memberRole(user, c.workspace_id)) === "owner" && !(await isGuest(user, c.workspace_id));
  if (user.apiScope === "read") return false;
  if (c.owner_id === user.id) return true;
  return !!c.shared && owner;
}
async function canSee(user: Identity, c: Row) {
  if (c.owner_id === user.id) return !!(await memberRole(user, c.workspace_id));
  return !!c.shared && !!(await memberRole(user, c.workspace_id)) && !(await isGuest(user, c.workspace_id));
}
const info = async (user: Identity, c: Row & { owner_name: string | null }, owner?: boolean): Promise<CollectionInfo> => ({
  id: c.id,
  name: c.name,
  icon: c.icon,
  query: c.query,
  shared: !!c.shared,
  mine: c.owner_id === user.id,
  canEdit: await canEditRow(user, c, owner),
  ownerName: c.owner_name ?? "",
});

// The collections a person sees in a workspace: their own and the shared
// ones (not for guests), in their order.
export async function listCollections(user: Identity, workspaceId: string): Promise<CollectionInfo[]> {
  const role = await memberRole(user, workspaceId);
  if (!role) return [];
  // Purged only when there is something to purge: a write on every
  // bootstrap would drop what the request remembered (modules/platform/read-memo.ts).
  const expired = Date.now() - COLLECTION_TRASH_DAYS * 86_400_000;
  const purgeable = () => and(isNotNull(collectionsTable.deleted_at), lt(collectionsTable.deleted_at, expired));
  if ((await orm.select({ one: q`1` }).from(collectionsTable).where(purgeable()).limit(1)).length) await changes(orm.delete(collectionsTable).where(purgeable()));
  const guest = await isGuest(user, workspaceId);
  const owner = role === "owner" && !guest;
  const c = collectionsTable,
    o = collectionOrderTable;
  const listed = await orm
    .select({ ...getTableColumns(c), owner_name: usersTable.name })
    .from(c)
    .leftJoin(usersTable, eq(usersTable.id, c.owner_id))
    .leftJoin(o, and(eq(o.collection_id, c.id), eq(o.user_id, user.id)))
    .where(and(eq(c.workspace_id, workspaceId), isNull(c.deleted_at), guest ? eq(c.owner_id, user.id) : or(eq(c.owner_id, user.id), eq(c.shared, 1))))
    .orderBy(q`${o.position} is null`, o.position, c.created_at, c.seq);
  return await mapAsync(listed, async (c) => await info(user, c, owner));
}
async function requireCollection(user: Identity, collectionId: string, edit = false, deleted = false): Promise<Row> {
  const [c]: (Row | undefined)[] = await orm
    .select()
    .from(collectionsTable)
    .where(and(eq(collectionsTable.id, collectionId), deleted ? isNotNull(collectionsTable.deleted_at) : isNull(collectionsTable.deleted_at)));
  if (!c || !(await canSee(user, c))) throw new HttpError(404, "Sammlung nicht gefunden.");
  if (edit && !(await canEditRow(user, c)))
    throw new HttpError(403, "Diese Sammlung ändern nur die Person, die sie erstellt hat, und Eigentümer des Arbeitsbereichs.");
  return c;
}
export async function getCollection(user: Identity, collectionId: string): Promise<CollectionInfo> {
  const c = await requireCollection(user, collectionId);
  const [owner] = await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, c.owner_id));
  return await info(user, { ...c, owner_name: owner?.name ?? null });
}

// ---- Changing ----

const nameSchema = z.string().trim().min(1).max(120);
const querySchema = z.string().trim().min(1).max(1000);
const iconSchema = z.string().trim().max(16);
function cleanQuery(raw: string) {
  const query = normalizeQuery(querySchema.parse(raw));
  if (!query) throw new HttpError(400, "Die Abfrage der Sammlung ist leer.");
  if (query.length > 1000) throw new HttpError(400, "Die Abfrage der Sammlung ist zu lang.");
  return query;
}
async function checkLimits(user: Identity, workspaceId: string, shared: boolean, except?: string) {
  const c = collectionsTable;
  const [{ n: own }] = await orm
    .select({ n: count() })
    .from(c)
    .where(and(eq(c.owner_id, user.id), eq(c.workspace_id, workspaceId), isNull(c.deleted_at), ne(c.id, except ?? "")));
  if (own >= MAX_COLLECTIONS) throw new HttpError(409, `Höchstens ${MAX_COLLECTIONS} Sammlungen je Person und Arbeitsbereich.`);
  if (!shared) return;
  if (await isGuest(user, workspaceId)) throw new HttpError(403, "Gäste können keine Sammlungen teilen.");
  const [{ n: sharedCount }] = await orm
    .select({ n: count() })
    .from(c)
    .where(and(eq(c.workspace_id, workspaceId), eq(c.shared, 1), isNull(c.deleted_at), ne(c.id, except ?? "")));
  if (sharedCount >= MAX_SHARED_COLLECTIONS) throw new HttpError(409, `Höchstens ${MAX_SHARED_COLLECTIONS} geteilte Sammlungen je Arbeitsbereich.`);
}
async function append(userId: string, collectionId: string, workspaceId: string) {
  await lockFor(`collection-order:${userId}`);
  const o = collectionOrderTable;
  const [{ p: last }] = await orm
    .select({ p: max(o.position) })
    .from(o)
    .innerJoin(collectionsTable, eq(collectionsTable.id, o.collection_id))
    .where(and(eq(o.user_id, userId), eq(collectionsTable.workspace_id, workspaceId)));
  await setPosition(userId, collectionId, (last ?? 0) + 1);
}
// The person's place of a collection in their sidebar.
async function setPosition(userId: string, collectionId: string, position: number) {
  const o = collectionOrderTable;
  await orm
    .insert(o)
    .values({ user_id: userId, collection_id: collectionId, position })
    .onConflictDoUpdate({ target: [o.user_id, o.collection_id], set: { position: q`excluded.position` } });
}
const createInput = z.object({ workspaceId: z.uuid(), name: nameSchema, query: z.string(), icon: iconSchema.optional(), shared: z.boolean().optional() });
export async function createCollection(user: Identity, raw: Parameters<typeof createInput.parse>[0]) {
  const b = createInput.parse(raw);
  await requireMember(user, b.workspaceId);
  const query = cleanQuery(b.query);
  await checkLimits(user, b.workspaceId, !!b.shared);
  const cid = id();
  const now = Date.now();
  {
    await orm.insert(collectionsTable).values({
      id: cid,
      workspace_id: b.workspaceId,
      owner_id: user.id,
      name: b.name,
      icon: b.icon ?? "",
      query,
      shared: b.shared ? 1 : 0,
      created_at: now,
      updated_at: now,
    });
    await append(user.id, cid, b.workspaceId);
  }
  if (b.shared) await audit(user.id, "collection.share", cid, b.name);
  return { id: cid, query };
}
const updateInput = z.object({ collectionId: z.uuid(), name: nameSchema.optional(), query: z.string().optional(), icon: iconSchema.optional(), shared: z.boolean().optional() });
export async function updateCollection(user: Identity, raw: Parameters<typeof updateInput.parse>[0]) {
  const b = updateInput.parse(raw);
  const c = await requireCollection(user, b.collectionId, true);
  const query = b.query === undefined ? c.query : cleanQuery(b.query);
  if (b.shared !== undefined && b.shared !== !!c.shared) {
    // Only its creator shares or unshares a collection.
    if (c.owner_id !== user.id) throw new HttpError(403, "Nur die Person, die die Sammlung erstellt hat, kann sie teilen.");
    if (b.shared) await checkLimits(user, c.workspace_id, true, c.id);
    await audit(user.id, b.shared ? "collection.share" : "collection.unshare", c.id, c.name);
  }
  await orm
    .update(collectionsTable)
    .set({ name: b.name ?? c.name, icon: b.icon ?? c.icon, query, shared: (b.shared ?? !!c.shared) ? 1 : 0, updated_at: Date.now() })
    .where(eq(collectionsTable.id, c.id));
  return { id: c.id, query };
}
const collectionIdSchema = z.uuid();
export async function deleteCollection(user: Identity, collectionId: Parameters<typeof collectionIdSchema.parse>[0]) {
  const c = await requireCollection(user, collectionIdSchema.parse(collectionId), true);
  await orm.update(collectionsTable).set({ deleted_at: Date.now() }).where(eq(collectionsTable.id, c.id));
  return { id: c.id };
}
export async function restoreCollection(user: Identity, collectionId: Parameters<typeof collectionIdSchema.parse>[0]) {
  const c = await requireCollection(user, collectionIdSchema.parse(collectionId), true, true);
  await checkLimits(user, c.workspace_id, !!c.shared && c.owner_id === user.id, c.id);
  await orm.update(collectionsTable).set({ deleted_at: null }).where(eq(collectionsTable.id, c.id));
  return { id: c.id };
}
const duplicateInput = z.object({ collectionId: z.uuid(), name: nameSchema.optional() });
export async function duplicateCollection(user: Identity, raw: Parameters<typeof duplicateInput.parse>[0]) {
  const b = duplicateInput.parse(raw);
  const c = await requireCollection(user, b.collectionId);
  return await createCollection(user, { workspaceId: c.workspace_id, name: b.name ?? c.name, query: c.query, icon: c.icon, shared: false });
}
// The person's order of the collections they see.
const reorderInput = z.object({ workspaceId: z.uuid(), order: z.array(z.uuid()).max(MAX_COLLECTIONS + MAX_SHARED_COLLECTIONS + 50) });
export async function reorderCollections(user: Identity, raw: Parameters<typeof reorderInput.parse>[0]) {
  const b = reorderInput.parse(raw);
  const visible = new Set((await listCollections(user, b.workspaceId)).map((c) => c.id));
  // (command() runs this in its transaction.)
  await forEachAsync(b.order
    .filter((cid) => visible.has(cid)), async (cid, i) => await setPosition(user.id, cid, i + 1));
}
// search.save (before #86): the kind and the space become part of the query.
const savedSearchInput = z.object({
  workspaceId: z.uuid(),
  name: nameSchema,
  query: z.string().trim().min(1).max(500),
  kind: z.enum(["all", "document", "database", "whiteboard", "row", "comment", "file"]),
  spaceId: z.uuid().nullish(),
});
export async function saveSearchAsCollection(user: Identity, raw: Parameters<typeof savedSearchInput.parse>[0]) {
  const b = savedSearchInput.parse(raw);
  await requireMember(user, b.workspaceId);
  let query = b.query;
  if (["document", "database", "whiteboard", "row"].includes(b.kind)) query += ` type:${b.kind === "row" ? "record" : b.kind}`;
  if (b.spaceId) {
    // Raw: read as a Space.
    const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", b.spaceId, b.workspaceId);
    if (!space || !(await spaceRole(user, space))) throw new HttpError(404, "Bereich nicht gefunden.");
    query += ` in:"${space.name.replace(/"/g, "")}"`;
  }
  return await createCollection(user, { workspaceId: b.workspaceId, name: b.name, query });
}

// ---- Evaluating ----

type Item = CollectionItem & {
  key: string;
  page: Page;
  updatedBy: string | null;
  // Records: the cells and fields the reader may see.
  cells?: Record<string, z.JSONType>;
  fields?: Field[];
};

function recordProperty(item: Item, foldedName: string) {
  const field = item.fields?.find((f) => foldName(f.name) === foldedName);
  if (!field || !item.cells) return null;

  const { type } = field;
  switch (type) {
    case "created_at":
      return { field, type, value: item.createdAt };
    case "updated_at":
      return { field, type, value: item.updatedAt };
    case "created_by":
      return { field, type, value: item.createdBy };
    case "updated_by":
      return { field, type, value: item.updatedBy };
    default:
      return { field, type, value: item.cells[field.id] };
  }
}
// What a rollup, a formula or the progress of sub-items comes to on a record,
// from the properties and related records its reader sees.
function workedOut(item: Item, field: Field, source: Awaited<ReturnType<typeof relatedData>>) {
  const fields = item.fields ?? [];
  const row: Parameters<typeof computedCells>[0] = {
    id: item.rowId,
    page_id: item.pageId,
    cells: Object.fromEntries(fields.map((f) => [f.id, item.cells?.[f.id]])),
    created_at: item.createdAt ?? undefined,
    updated_at: item.updatedAt ?? undefined,
    created_by: item.createdBy ?? undefined,
    updated_by: item.updatedBy ?? undefined,
  };
  return computedCells(row, fields, source.related, source.relatedSchemas, undefined, new Set([field.id]))[field.id];
}

export type EvalOptions = {
  timeZone?: string;
  now?: Date;
  limit?: number;
  offset?: number;
  spaceId?: string;
  types?: ItemType[];
  excludeDays?: boolean;
  // Leave archived pages (#806) and their records out (the query block, #808).
  excludeArchived?: boolean;
  // Also each result's values of these properties as text (`values`, by
  // the name asked for; the query block's columns, #808).
  values?: string[];
};

const fold = (s: string) => s.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const validZone = (zone: string | undefined) => {
  if (!zone) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
};
const PAGE_TYPES = {
  document: "document",
  database: "database",
  whiteboard: "whiteboard",
  journal: "journal",
  dashboard: "dashboard",
  notebook: "notebook",
  workflow: "document",
  folder: "folder",
} satisfies Record<Page["kind"], ItemType>;
const isComputed = (type: PagePropertyType): type is "created_at" | "updated_at" | "created_by" | "updated_by" => isComputedProperty(type);
const searchText = z.string();
const isText = (value: z.JSONType | QueryNode | undefined): value is string => searchText.safeParse(value).success;
const typeMatches = (item: ItemType, wanted: ItemType | null) =>
  !!wanted && (item === wanted || (wanted === "document" && (item === "journal" || item === "dashboard" || item === "notebook")));

// The keys ("pageId" or "pageId:rowId") whose indexed title and text
// contain every word of a text (#1608, modules/search/search-words.ts), or with
// `exact` (written in quotes) the text as it stands.
async function textMatches(workspaceId: string, text: string, exact: boolean): Promise<Set<string>> {
  const value = text.trim().slice(0, 200);
  if (!value) return new Set();
  const match = wordsMatch(exact ? { phrase: value, terms: [value] } : searchWords(value));
  const rows = await all<{ page_id: string; row_id: string }>(
    `SELECT s.page_id,s.row_id FROM search_index s JOIN pages p ON p.id=s.page_id WHERE ${match.where} AND p.workspace_id=? LIMIT 50000`,
    ...match.whereArgs,
    workspaceId,
  );
  return new Set(rows.filter((r) => !/^[cmf]:/.test(r.row_id)).map((r) => (r.row_id ? `${r.page_id}:${r.row_id}` : r.page_id)));
}

// The pages and records of a workspace that match a query, as the person
// may read them, latest change first. Paged with `offset` and `limit`:
// the permission filter runs before, and the order is total (ties by key),
// so consecutive pages neither repeat nor skip a match (#270).
export async function evaluateQuery(user: Identity, workspaceId: string, input: string | QueryNode | null, options: EvalOptions = {}): Promise<CollectionResults> {
  const node = isText(input) ? parseQuery(input).node : input;
  const timeZone = validZone(options.timeZone);
  const now = options.now ?? new Date();
  const limit = Math.max(0, Math.floor(options.limit ?? COLLECTION_RESULTS));
  const offset = Math.max(0, Math.floor(options.offset ?? 0)) || 0;
  // Keep the index current for this request (as the search does).
  await refreshSearchIndex();
  const conds = conditions(node);
  // Names mean the tag or definition of a page's context: the workspace's
  // or its space's (#136); one name may stand for one per space.
  const tags = await workspaceTags(workspaceId);
  const tagsByName = new Map<string, string[]>();
  for (const t of tags) tagsByName.set(foldName(t.name), [...(tagsByName.get(foldName(t.name)) ?? []), t.id]);
  const tagIn = (spaceId: string, name: string) => tags.find((t) => inScope(t, spaceId) && foldName(t.name) === name)?.id;
  const defs = await workspaceProperties(workspaceId);
  const defByName = new Map(defs.map((d) => [foldName(d.name), d]));
  const defIn = (spaceId: string, name: string) => defs.find((d) => inScope(d, spaceId) && foldName(d.name) === name);
  const members = new Map(
    (
      await orm
        .select({ id: usersTable.id, name: usersTable.name })
        .from(usersTable)
        .where(
          or(
            inArray(usersTable.id, orm.select({ id: membersTable.user_id }).from(membersTable).where(eq(membersTable.workspace_id, workspaceId))),
            inArray(usersTable.id, orm.select({ id: pagesTable.created_by }).from(pagesTable).where(eq(pagesTable.workspace_id, workspaceId))),
          ),
        )
    ).map(
      (u) => [u.id, u.name],
    ),
  );
  const people = (uid: string) => members.get(uid);
  // Raw: read as Spaces and Pages.
  const spaces = await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", workspaceId);
  const spaceName = new Map(spaces.map((s) => [s.id, s.name]));
  // Which kinds of items can match at all.
  const allowedTypes = possibleTypes(node);
  const wantType = (t: ItemType) =>
    (!allowedTypes || [...allowedTypes].some((w) => typeMatches(t, w))) && (!options.types || options.types.some((w) => typeMatches(t, w)));
  const locked = await lockedPageIds(user, workspaceId);
  let encryptedLeftOut = false;
  const pages = await all<Page & { created: string | null }>(
    `SELECT p.*,COALESCE(p.created_at,(SELECT MIN(s.created_at) FROM snapshots s WHERE s.page_id=p.id),p.updated_at) created
     FROM pages p WHERE p.workspace_id=? AND p.deleted_at IS NULL AND COALESCE(p.synced,0)=0${options.excludeArchived ? " AND p.archived_at IS NULL" : ""}${options.spaceId ? " AND p.space_id=?" : ""}`,
    workspaceId,
    ...(options.spaceId ? [options.spaceId] : []),
  );
  const roles = new Map<string, Awaited<ReturnType<typeof pageRole>>>();
  const readable = await filterAsync(pages, async (p) => {
    if (locked.has(p.id)) return false;
    const role = await pageRole(user, p);
    roles.set(p.id, role);
    if (!role) return false;
    if (await isEncryptedPage(p)) {
      encryptedLeftOut = true;
      return false;
    }
    return true;
  });
  // Tags of pages, the last editor of each page.
  const pageTags = new Map<string, string[]>();
  for (const link of await orm
    .select({ page_id: pageTagLinksTable.page_id, tag_id: pageTagLinksTable.tag_id })
    .from(pageTagLinksTable)
    .innerJoin(pageTagsTable, eq(pageTagsTable.id, pageTagLinksTable.tag_id))
    .where(eq(pageTagsTable.workspace_id, workspaceId))
    .orderBy(pageTagLinksTable.position, pageTagsTable.position))
    (pageTags.get(link.page_id) ?? pageTags.set(link.page_id, []).get(link.page_id)!).push(link.tag_id);
  const needsEditor = conds.some((c) => c.type === "editor" || (c.type === "prop" && defByName.get(foldName(c.name ?? ""))?.type === "updated_by"));
  const editors = new Map<string, string>();
  if (needsEditor)
    for (const e of await orm
      .select({ page_id: pageEditsTable.page_id, user_id: pageEditsTable.user_id })
      .from(pageEditsTable)
      .innerJoin(pagesTable, eq(pagesTable.id, pageEditsTable.page_id))
      .where(eq(pagesTable.workspace_id, workspaceId))
      .orderBy(pageEditsTable.at))
      editors.set(e.page_id, e.user_id);
  const items: Item[] = [];
  for (const p of readable) {
    const type = PAGE_TYPES[p.kind] ?? "document";
    if (!wantType(type) || (options.excludeDays && p.journal_date)) continue;
    items.push({
      key: p.id,
      pageId: p.id,
      type,
      title: p.title,
      icon: p.icon,
      spaceId: p.space_id,
      tags: pageTags.get(p.id) ?? [],
      createdAt: p.created,
      updatedAt: p.updated_at,
      createdBy: p.created_by ?? null,
      creatorName: (p.created_by && people(p.created_by)) || "",
      updatedBy: editors.get(p.id) ?? p.created_by ?? null,
      ...(!!p.journal_date && { journalDate: p.journal_date }),
      page: p,
    });
  }
  // Records of the databases the person may read.
  if (wantType("record")) {
    for (const p of readable) {
      if (p.kind !== "database") continue;
      const [stored] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, p.id));
      if (!stored) continue;
      const fields: Field[] = JSON.parse(stored.fields);
      const role = roles.get(p.id)!;
      const hidden = await hiddenFieldsFor(user, p, fields, role);
      const shown = hidden.size ? fields.filter((f) => !hidden.has(f.id)) : fields;
      const titleField = fields[0] && !hidden.has(fields[0].id) ? fields[0].id : null;
      const tagFields = shown.filter(isTagField);
      const resolve = await rowRoleResolver(user, p, role);
      const r = rowsTable;
      const records = await orm
        .select({ id: r.id, cells: r.cells, access: r.access, created_by: r.created_by, updated_by: r.updated_by, created_at: r.created_at, updated_at: r.updated_at, icon: r.icon })
        .from(r)
        .where(eq(r.page_id, p.id));
      for (const row of records) {
        if (!resolve(row)) continue;
        const cells: Record<string, z.JSONType> = JSON.parse(row.cells);
        const own = new Set<string>();
        for (const f of tagFields) {
          const value = cells[f.id];
          if (Array.isArray(value))
            for (const v of value) {
              const tagId = isText(v) ? tagIn(p.space_id, foldName(v)) : undefined;
              if (tagId) own.add(tagId);
            }
        }
        items.push({
          key: `${p.id}:${row.id}`,
          pageId: p.id,
          rowId: row.id,
          type: "record",
          title: titleField ? cellText(cells[titleField]) : "",
          icon: row.icon || "",
          spaceId: p.space_id,
          database: p.title,
          tags: tags.filter((t) => own.has(t.id)).map((t) => t.id),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          createdBy: row.created_by,
          creatorName: (row.created_by && people(row.created_by)) || "",
          updatedBy: row.updated_by ?? row.created_by,
          page: p,
          cells,
          fields: shown,
        });
      }
    }
  }
  // Text conditions: one look into the index each.
  const texts = new Map<string, Set<string>>();
  const textKey = (value: string, exact: boolean) => `${exact ? '"' : ""}${value}`;
  for (const c of conds) if (c.type === "text" && !texts.has(textKey(c.value, !!c.quoted))) texts.set(textKey(c.value, !!c.quoted), await textMatches(workspaceId, c.value, !!c.quoted));
  // Page property values, by property.
  const values = new Map<string, Map<string, z.JSONType>>();
  const valuesOf = async (def: PagePropertyDef) => {
    if (!values.has(def.id))
      values.set(
        def.id,
        new Map(
          (
            await orm
              .select({ page_id: pagePropertyValuesTable.page_id, value: pagePropertyValuesTable.value })
              .from(pagePropertyValuesTable)
              .where(eq(pagePropertyValuesTable.property_id, def.id))
          ).map((v) => {
            let value: z.JSONType = null;
            try {
              value = JSON.parse(v.value);
            } catch {}
            return [v.page_id, value];
          }),
        ),
      );
    return values.get(def.id)!;
  };
  const isMe = (value: string) => /^(me|ich|moi)$/i.test(value.trim());
  const personMatches = (uid: string | null, value: string) => {
    if (!uid) return false;
    if (isMe(value)) return uid === user.id;
    return fold(people(uid) ?? "").includes(fold(value.trim()));
  };
  const ranges = new Map<string, Awaited<ReturnType<typeof dateRange>>>();
  const rangeOf = (value: string) => {
    if (!ranges.has(value)) ranges.set(value, dateRange(value, now, timeZone));
    return ranges.get(value)!;
  };
  const spaceMatches = (spaceId: string, value: string) => spaceId === value || foldName(spaceName.get(spaceId) ?? "") === foldName(value);
  const propMatches = async (item: Item, c: Cond): Promise<boolean | null> => {
    const name = foldName(c.name ?? "");
    // A record's own property of that name first.
    const record = recordProperty(item, name);
    if (record) return valueMatches(record.type ?? "text", record.value, c);
    const def = defIn(item.page.space_id, name);
    if (!def) return defByName.has(name) ? false : null;
    let value: z.JSONType | undefined;
    if (isComputed(def.type)) {
      // A record has its database's (as before #86).
      const page: Page & { created?: string | null } = item.page;
      const of = item.rowId
        ? { created_at: page.created ?? null, updated_at: page.updated_at, created_by: page.created_by ?? null, updated_by: editors.get(page.id) ?? page.created_by ?? null }
        : { created_at: item.createdAt, updated_at: item.updatedAt, created_by: item.createdBy, updated_by: item.updatedBy };
      value = of[def.type];
    } else value = (await valuesOf(def)).get(item.pageId);
    return valueMatches(def.type, value, c);
  };
  const valueMatches = (fieldType: Field["type"] | PagePropertyType, value: z.JSONType | undefined, c: Cond) => {
    const dateLike = fieldType === "date" || fieldType === "created_at" || fieldType === "updated_at";
    if (dateLike && isRelativeDate(c.value) && !["*", "-", ""].includes(c.value)) {
      const range = rangeOf(c.value);
      return !!range && isText(value) && inDateRange(value, range, timeZone);
    }
    const type = PAGE_PROPERTY_TYPES.find((entry) => entry === fieldType) ?? "text";
    const filter = propertyFilter("", type, c.value.trim(), !!c.quoted);
    if (!filter) return false;
    const plain = type === "text" && z.util.isObject(value) ? cellText(value) : value;
    return matchesPropertyFilter({ type }, plain, filter, people, user.id);
  };
  const test = async (item: Item, n: QueryNode): Promise<boolean> => {
    let result: boolean;
    if (isGroup(n)) result = n.type === "and" ? (await everyAsync(n.items, async (x) => await test(item, x))) : (await someAsync(n.items, async (x) => await test(item, x)));
    else
      switch (n.type) {
        case "text":
          result = !!texts.get(textKey(n.value, !!n.quoted))?.has(item.key);
          break;
        case "title":
          result = fold(item.title).includes(fold(n.value.trim()));
          break;
        case "tag": {
          // With the tags below it (a path, #1045): #Health also means
          // "Health/Skin/Eczema", even without a tag "Health" itself.
          const named = [...new Set([...(tagsByName.get(foldName(n.value)) ?? []), ...tagIdsWithinName(tags, foldName(n.value))])];
          const tagIds = named.length ? named : undefined;
          if (!tagIds) {
            // An unknown tag is searched as a word, as before.
            result = await textMatchesNow(`#${n.value}`, item.key);
            break;
          }
          // Records also carry their database's tags (#79).
          result = tagIds.some((tagId) => item.tags.includes(tagId) || (!!item.rowId && !!pageTags.get(item.pageId)?.includes(tagId)));
          break;
        }
        case "prop": {
          const m = await propMatches(item, n);
          result = m === null ? (await textMatchesNow(`${n.name}:${n.value}`, item.key)) : m;
          break;
        }
        case "creator":
          result = personMatches(item.createdBy, n.value);
          break;
        case "editor":
          result = personMatches(item.updatedBy, n.value);
          break;
        case "created":
        case "updated": {
          const range = rangeOf(n.value);
          result = !!range && inDateRange(n.type === "created" ? item.createdAt : item.updatedAt, range, timeZone);
          break;
        }
        case "type":
          result = typeMatches(item.type, itemTypeOf(n.value));
          break;
        case "in":
          result = spaceMatches(item.spaceId, n.value.trim());
          break;
        default:
          result = false;
      }
    return n.not ? !result : result;
  };
  const textMatchesNow = async (phrase: string, key: string) => {
    const at = textKey(phrase, true);
    if (!texts.has(at)) texts.set(at, await textMatches(workspaceId, phrase, true));
    return texts.get(at)!.has(key);
  };
  const matched = node ? (await filterAsync(items, async (item) => await test(item, node))) : items;
  // Latest change first; equal times by key so the order is the same on
  // every request (pages stay consistent).
  matched.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const end = offset + limit;
  const shown = matched.slice(offset, end);
  // Property values as text, by the name asked for: a record's own
  // property of that name first, else the page property (as filtering).
  const valueTexts = new Map<string, Record<string, string>>();
  // The same values as people read them (modules/database-model/cell-label.ts); the plain ones
  // are what a block sorts and groups by.
  const shownTexts = new Map<string, Record<string, string>>();
  if (options.values?.length) {
    // What a database's properties need to be worked out and named: read once,
    // and other databases only for a relation, rollup, formula or progress.
    const wantedNames = new Set(options.values.slice(0, 20).map(foldName));
    const sources = new Map<string, ReturnType<typeof readSource>>();
    const readSource = async (item: Item) => {
      const wanted = (item.fields ?? []).filter((f) => wantedNames.has(foldName(f.name)));
      const none: Awaited<ReturnType<typeof relatedData>> = { related: {}, relatedSchemas: {} };
      const { related, relatedSchemas } = wanted.some((f) => ["relation", "rollup", "formula", "progress"].includes(f.type)) ? await relatedData(user, item.page) : none;
      return {
        related,
        relatedSchemas,
        names: Object.fromEntries(Object.entries(related).map(([pid, list]) => [pid, list.map((r) => ({ id: r.id, cells: { title: cellText(r.cells[relatedSchemas[pid]?.[0]?.id || "title"]) } }))])),
        sprints: wanted.some((f) => f.type === "sprint") ? ((await databaseSettings(item.pageId)).sprints ?? []) : [],
      };
    };
    const sourceOf = (item: Item) => {
      const known = sources.get(item.pageId) ?? readSource(item);
      sources.set(item.pageId, known);
      return known;
    };
    const readers = [...members].map(([id, name]) => ({ id, name }));
    const tag = localeTag(contentLocale());
    const hours = await userClockHours(user.id, contentLocale());
    const shownText = (field: Field, value: RecordRow["cells"][string], extra: CellLabelContext = {}) =>
      field.type === "checkbox" ? (value === true || value === "true" ? "✓" : "") : cellLabel(field, value, { members: readers, zone: timeZone, tag, hours, t: ct, ...extra });
    const text = (type: string, value: RecordRow["cells"][string]): string => {
      if (value === null || value === undefined || value === "") return "";
      if (type === "person" || type === "created_by" || type === "updated_by")
        return (Array.isArray(value) ? value : [value]).map((v) => (isText(v) ? (people(v) ?? "") : "")).filter(Boolean).join(", ");
      if (type === "checkbox") return value === true || value === "true" ? "✓" : "";
      return cellText(value);
    };
    for (const item of shown) {
      const out: Record<string, string> = {},
        read: Record<string, string> = {};
      for (const wanted of options.values.slice(0, 20)) {
        const name = foldName(wanted);
        const record = recordProperty(item, name);
        if (record) {
          const { field } = record;
          const source = await sourceOf(item);
          const worked = ["rollup", "formula", "progress"].includes(field.type) ? workedOut(item, field, source) : record.value;
          read[wanted] = shownText(field, worked, { fields: item.fields, related: source.names, schemas: source.relatedSchemas, sprints: source.sprints });
          // Ids sort by the names they stand for.
          out[wanted] = listsNames(field) || field.type === "checklist" ? read[wanted] : text(field.type, worked);
          continue;
        }
        const def = defIn(item.spaceId, name);
        if (!def) continue;
        if (isComputed(def.type)) {
          const of = { created_at: item.createdAt, updated_at: item.updatedAt, created_by: item.createdBy, updated_by: item.updatedBy };
          out[wanted] = text(def.type, of[def.type]);
          read[wanted] = shownText(def, of[def.type]);
        } else if (!item.rowId) {
          const value = (await valuesOf(def)).get(item.pageId);
          out[wanted] = text(def.type, value);
          read[wanted] = def.type === "text" ? out[wanted] : shownText(def, value);
        }
      }
      valueTexts.set(item.key, out);
      shownTexts.set(item.key, read);
    }
  }
  return {
    items: shown.map(
      (i): CollectionItem => ({
        pageId: i.pageId,
        ...(!!i.rowId && { rowId: i.rowId }),
        type: i.type,
        title: i.title,
        icon: i.icon,
        spaceId: i.spaceId,
        ...(i.database !== undefined && { database: i.database }),
        tags: i.tags,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
        createdBy: i.createdBy,
        creatorName: i.creatorName,
        ...(!!i.journalDate && { journalDate: i.journalDate }),
        ...(valueTexts.has(i.key) && { values: valueTexts.get(i.key), shown: shownTexts.get(i.key) }),
      }),
    ),
    total: matched.length,
    offset,
    truncated: matched.length > end,
    nextOffset: matched.length > end ? end : null,
    encryptedLeftOut,
  };
}

// GET /api/collections/{id}: a collection with its current results.
export async function runCollection(user: Identity, collectionId: string, options: EvalOptions = {}) {
  const collection = await getCollection(user, collectionId);
  const [c] = await orm.select({ workspace_id: collectionsTable.workspace_id }).from(collectionsTable).where(eq(collectionsTable.id, collectionId));
  return { collection, ...(await evaluateQuery(user, c!.workspace_id, collection.query, options)) };
}
// The results of a query not saved yet (the editor's preview).
export async function previewQuery(user: Identity, workspaceId: string, query: string, options: EvalOptions = {}) {
  await requireMember(user, workspaceId);
  return { query: normalizeQuery(query.slice(0, 1000)), ...(await evaluateQuery(user, workspaceId, query.slice(0, 1000), { ...options, offset: 0, limit: Math.min(options.limit ?? 50, 50) })) };
}

// The documents module reaches these through the platform slot (modules/platform/search-port.ts).
declare module "@/modules/platform/search-port" {
  interface SearchPort {
    listCollections: typeof import("@/modules/search/collections").listCollections;
    getCollection: typeof import("@/modules/search/collections").getCollection;
    evaluateQuery: typeof import("@/modules/search/collections").evaluateQuery;
  }
}
registerSearchPort("listCollections", listCollections);
registerSearchPort("getCollection", getCollection);
registerSearchPort("evaluateQuery", evaluateQuery);
