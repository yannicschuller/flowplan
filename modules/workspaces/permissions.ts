import { and, eq, gte, inArray, isNotNull, or, sql, type Placeholder } from "drizzle-orm";
import { all, inTransaction, one, writeGeneration } from "@/modules/platform/db";
import { orm, prepared } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { callPageSharesTable } from "@/modules/platform/db-schema/call-page-shares";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowGrantsTable } from "@/modules/platform/db-schema/row-grants";
import { rowTrashTable } from "@/modules/platform/db-schema/row-trash";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { restrictedRows } from "./workspaces-indexes";
import { cacheVersion, readCacheVersion, VersionedCache } from "@/modules/platform/cache-versions";
import { HttpError } from "@/modules/platform/http-error";
import { inReadMemo, keepUntil, memoized, peekMemo, primeMemo, withOwnReadMemo } from "@/modules/platform/read-memo";
import type { Identity, Page, Role, Space } from "@/modules/shared/types";
export const rank = { viewer: 1, editor: 2, owner: 3 } satisfies Record<Role, number>;
// The groups a person is in (`group_id IN (SELECT group_id FROM group_members WHERE user_id=?)`).
export const groupsOf = (userId: string | Placeholder) =>
  orm.select({ group_id: groupMembersTable.group_id })
    .from(groupMembersTable)
    .where(eq(groupMembersTable.user_id, userId));
// The lookups below are remembered within a request or command until the
// next write (modules/platform/read-memo.ts): checking many pages asks once per
// workspace, space, grant target and parent page.
export async function memberRole(user: Pick<Identity, "id">, workspace: string): Promise<Role | null> {
  return await memoized(`member:${workspace}:${user.id}`, async () =>
    (await orm.select({ role: sql<Role>`${membersTable.role}` }).from(membersTable).where(and(eq(membersTable.workspace_id, workspace), eq(membersTable.user_id, user.id))).limit(1))[0]?.role || null,
  );
}
export async function isGuest(user: Pick<Identity, "id">, workspace: string) {
  return await memoized(`guest:${workspace}:${user.id}`, async () =>
    (await orm.select({ one: sql`1` }).from(workspaceGuestsTable).where(and(eq(workspaceGuestsTable.workspace_id, workspace), eq(workspaceGuestsTable.user_id, user.id))).limit(1)).length > 0,
  );
}
// Stored rows, shared by the checks: never handed out or changed.
const spaceRow = async (id: string) =>
  await memoized(`space:${id}`, async () => await one<Space>("SELECT * FROM spaces WHERE id=?", id));
const pageRow = async (id: string) =>
  await memoized(`page:${id}`, async () => await one<Page>("SELECT * FROM pages WHERE id=?", id));
// Guests act only on what is shared with them; workspace-wide actions need
// full membership. Their stored role caps what page grants allow.
export async function requireMember(
  user: Identity,
  workspace: string,
  min: Role = "viewer",
) {
  const role = await memberRole(user, workspace);
  if (!role || rank[role] < rank[min])
    throw new HttpError(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  // Read tokens never write, whichever route they come through.
  if (min !== "viewer" && user.apiScope === "read")
    throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (min !== "viewer" && await isGuest(user, workspace))
    throw new HttpError(
      403,
      "Gäste haben nur Zugriff auf die für sie freigegebenen Seiten.",
    );
  return role;
}
// A grant counts only for the resource it was written for: a page or a
// space, in its workspace. Pages and spaces once could share an id (an
// encrypted space chooses its own), so the id alone does not say which.
async function grantRole(user: Pick<Identity, "id">, kind: "page" | "space", resource: string, workspace: string): Promise<Role | null> {
  return await memoized(`grant:${kind}:${workspace}:${resource}:${user.id}`, async () => {
    const grants = await grantRoles().execute({ resource, kind, workspace, userId: user.id });
    return grants.sort((a, b) => rank[b.role] - rank[a.role])[0]?.role || null;
  });
}
// Prepared once: asked for every page a command checks (a duplicated
// selection, #675, checks thousands), where building the SQL each time
// cost more than running it.
const grantRoles = prepared(() => {
  const g = grantsTable,
    userId = sql.placeholder("userId");
  return orm
    .select({ role: sql<Role>`${g.role}` })
    .from(g)
    .where(
      and(
        eq(g.resource_id, sql.placeholder("resource")),
        eq(g.resource_kind, sql.placeholder("kind")),
        eq(g.workspace_id, sql.placeholder("workspace")),
        or(eq(g.user_id, userId), inArray(g.group_id, groupsOf(userId))),
      ),
    )
    .prepare("grant_roles");
});
export async function spaceRole(user: Pick<Identity, "id">, space: Space, depth = 0): Promise<Role | null> {
  if (space.deleted_at) return null;
  const membership = await memberRole(user, space.workspace_id);
  if (!membership) return null;
  // A sub-space (#818, modules/workspaces/subspaces.ts): nothing once a space it sits in
  // is gone (trash, another workspace, a loop); with inherited access
  // ("team") the parent's role – its own grants and owner do not count –,
  // with its own access ("private") the owner and its grants only, so it
  // can be narrower than the parent's.
  if (space.parent_id) {
    const parent = depth < SUBSPACE_LOOKUP ? await spaceRow(space.parent_id) : undefined;
    if (!parent || parent.workspace_id !== space.workspace_id) return null;
    const above = await spaceRole(user, parent, depth + 1);
    if (space.visibility === "team") return above;
    if (parent.deleted_at || (await trashedAbove(parent, depth + 1))) return null;
  }
  if (space.owner_id === user.id) return membership;
  const grant = await grantRole(user, "space", space.id, space.workspace_id);
  if (grant) return rank[grant] < rank[membership] ? grant : membership;
  return space.visibility === "team" && !(await isGuest(user, space.workspace_id))
    ? membership
    : null;
}
// The spaces of `spaces` the person may write in (spaceRole() editor or
// owner) – for the bootstrap (#909): the sidebar offers a sub-space's
// "Neue Seite", "Unterbereich hinzufügen", "Nach oben/unten" and its
// settings only where the server would allow them. Guests write only in
// pages shared with them, never in a space.
export async function writableSpaceIds(user: Identity, workspace: string, spaces: Space[]): Promise<string[]> {
  if (await isGuest(user, workspace)) return [];
  const ids: string[] = [];
  for (const space of spaces) {
    if (space.workspace_id !== workspace) continue;
    const role = await spaceRole(user, space);
    if (role === "editor" || role === "owner") ids.push(space.id);
  }
  return ids;
}
// How far spaceRole() follows parents: deeper than any sub-space may sit
// (modules/workspaces/subspaces.ts SUBSPACE_DEPTH), so a loop ends.
const SUBSPACE_LOOKUP = 8;
// Whether a space above `space` is in the trash or missing.
async function trashedAbove(space: Space, depth: number): Promise<boolean> {
  for (let s: Space | undefined = space; s?.parent_id; depth++) {
    if (depth >= SUBSPACE_LOOKUP) return true;
    s = await spaceRow(s.parent_id);
    if (!s || s.deleted_at || s.workspace_id !== space.workspace_id) return true;
  }
  return false;
}
// Whether joining a group gives the person no read access they do not have
// already (#473): every space and page the group holds a grant on must be
// readable without it. A trashed space counts as it will be once restored.
export async function canJoinGroup(user: Identity, groupId: string, workspace: string) {
  const grants = await orm
    .select({ resource_id: sql<string>`${grantsTable.resource_id}`, resource_kind: grantsTable.resource_kind })
    .from(grantsTable)
    .where(and(eq(grantsTable.group_id, groupId), eq(grantsTable.workspace_id, workspace)));
  for (const g of grants) {
    if (g.resource_kind === "space") {
      const space = await spaceRow(g.resource_id);
      if (space && !(await spaceRole(user, { ...space, deleted_at: null }))) return false;
    } else {
      const page = await pageRow(g.resource_id);
      if (page && !(await pageRole(user, page))) return false;
    }
  }
  return true;
}
// A draft of a saved page template (#461, modules/templates/template-drafts.ts) is read
// only by whoever opened it – no grant, space or ownership lets anyone else
// in, and nothing below it either.
const othersDraft = (user: Identity, page: Pick<Page, "template_draft" | "created_by">) => !!page.template_draft && page.created_by !== user.id;
// The role a person has on a page: as stored (grants, spaces, parents –
// storedPageRole), raised while a call they are in shares the page with
// everyone in it ("Seite freigeben", modules/calls/page-share.ts).
export async function pageRole(user: Identity, page: Page | PageLink): Promise<Role | null> {
  const stored = await storedPageRole(user, page);
  if (stored === "owner" || stored === "editor" || user.apiScope) return stored;
  const shared = await callShareRole(user, page.id);
  if (!shared) return stored;
  return shared === "editor" ? "editor" : (stored ?? "viewer");
}
// The right a running call gives this person on a page (null: none): the
// page shared in a call they are in now – present in it, not gone stale
// (modules/calls/store.ts STALE_MS). Ends when they leave, the share stops or
// the call ends. "commenter" and "viewer" both read; only "commenter"
// comments (requireCommentRight()).
const CALL_STALE_MS = 70_000;
type CallShare = "viewer" | "commenter" | "editor";
export async function callShareRole(user: Pick<Identity, "id">, pageId: string): Promise<CallShare | null> {
  return (await callSharedPages(user)).get(pageId) ?? null;
}
// Every page a running call shares with this person now, with the highest
// right per page. A kept answer built from it lasts until the first of
// these presences would go stale (modules/platform/kept-answers.ts).
export async function callSharedPages(user: Pick<Identity, "id">): Promise<ReadonlyMap<string, CallShare>> {
  const rows = await memoized(`callshare:${user.id}`, async () =>
    await orm
      .select({ page_id: callPageSharesTable.page_id, role: sql<CallShare>`${callPageSharesTable.role}`, seen_at: callMembersTable.seen_at })
      .from(callPageSharesTable)
      .innerJoin(callMembersTable, eq(callMembersTable.call_id, callPageSharesTable.call_id))
      .where(and(eq(callMembersTable.user_id, user.id), gte(callMembersTable.seen_at, Date.now() - CALL_STALE_MS))),
  );
  const order = { viewer: 1, commenter: 2, editor: 3 } as const;
  const best = new Map<string, CallShare>();
  for (const r of rows) {
    keepUntil(r.seen_at + CALL_STALE_MS);
    const had = best.get(r.page_id);
    if (!had || order[r.role] > order[had]) best.set(r.page_id, r.role);
  }
  return best;
}
// The call's share alone gives this person the page (no stored role): its right.
export async function callShareOnly(user: Identity, page: Page) {
  if (user.apiScope || (await storedPageRole(user, page))) return null;
  return await callShareRole(user, page.id);
}
// Whoever reads a page may comment on it – except someone it is only shared
// with in a call as "Lesen" (modules/calls/page-share.ts).
export async function requireCommentRight(user: Identity, page: Page) {
  if ((await callShareOnly(user, page)) === "viewer") throw new HttpError(403, "In diesem Anruf darfst du diese Seite nur lesen.");
}
// The role as stored, without a call's share: what may be kept across
// requests (a share ends with the clock, without a write).
export async function storedPageRole(user: Identity, page: Page | PageLink): Promise<Role | null> {
  // Known from the roles of all pages of the workspace (workspaceRoles()),
  // when they were computed in this request for the page as it is stored.
  const known = knownRole(user, page) ?? knownRole(user, page, await keptRoles(user, page.workspace_id));
  if (known !== undefined) return known;
  // A page given without the column (a partial row): as it is stored.
  if (othersDraft(user, "template_draft" in page ? page : ((await pageRow(page.id)) ?? page))) return null;
  if (page.space_id === null) return null;
  const space = await spaceRow(page.space_id);
  if (!space || space.deleted_at) return null;
  const membership = await memberRole(user, page.workspace_id);
  if (!membership) return null;
  const direct = await grantRole(user, "page", page.id, page.workspace_id);
  if (direct) return rank[direct] < rank[membership] ? direct : membership;
  const seen = new Set<string>();
  let current: Page | PageLink | undefined = page;
  while (current?.parent_id) {
    if (seen.has(current.id)) return null;
    seen.add(current.id);
    // Below a record (#231): the record's role – its database's role with
    // the record's own rules (readonly, private, record grants,
    // subPageRecordRole() below). A grant on the page itself or on a page between
    // it and the record (checked above, on the way up) still wins, as a
    // page shared from a private space does.
    if (current.parent_row_id) {
      const database = await pageRow(current.parent_id);
      if (database) return await subPageRecordRole(user, database, current.parent_row_id);
    }
    current = await pageRow(current.parent_id);
    if (current && othersDraft(user, current)) return null;
    if (current) {
      const inherited = await grantRole(user, "page", current.id, page.workspace_id);
      if (inherited)
        return rank[inherited] < rank[membership] ? inherited : membership;
    }
  }
  return space ? (await spaceRole(user, space)) : null;
}
export async function requirePage(
  user: Identity,
  pageId: string,
  write = false,
  allowDeleted = false,
): Promise<Page> {
  const stored = await pageRow(pageId);
  // A copy: callers may change the page they get.
  const page = stored && { ...stored };
  if (!page || (!allowDeleted && page.deleted_at))
    throw new HttpError(404, "Seite nicht gefunden.");
  const role = await pageRole(user, page);
  if (!role || (write && rank[role] < 2))
    throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  if (write && user.apiScope === "read")
    throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  return page;
}
// Sharing a page further – links, publishing, their passwords and end
// dates, record links, own domains – needs an editing right of the
// person's own. A right that only a running call gives (callShareRole) is
// for working on the content while the call lasts, never for access that
// outlives it.
export async function assertSharingRight(user: Identity, page: Page) {
  if (user.apiScope) return;
  const stored = await storedPageRole(user, page);
  if (!stored || rank[stored] < 2) throw new HttpError(403, "Keine Berechtigung für diese Seite.");
}
export async function requirePageSharer(user: Identity, pageId: string): Promise<Page> {
  const page = await requirePage(user, pageId, true);
  await assertSharingRight(user, page);
  return page;
}
export function requireAdmin(user: Identity) {
  if (!user.isAdmin)
    throw new HttpError(403, "Administrator-Gruppe erforderlich.");
}

// ---- A record's role: the database page role with the record's own rules
// (readonly, private, record grants) – for records and for pages below them.
// Moved here from modules/record-access/row-access.ts, whose remaining checks
// import these: pageRole() needs subPageRecordRole(), and that file reaches
// this module for groupsOf/pageRole anyway. ----
export type RowGrant = {
  user_id: string;
  group_id: string;
  role: "viewer" | "editor";
};
export type AccessRow = { id: string; access?: string; created_by?: string | null };
const lower = (a: Role, b: Role) => (rank[a] < rank[b] ? a : b);
export const ACCESS_ROW = { id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by };
export const GRANT = { user_id: rowGrantsTable.user_id, group_id: rowGrantsTable.group_id, role: rowGrantsTable.role };
export async function rowRoleResolver(
  user: Identity,
  page: Page,
  role?: Awaited<ReturnType<typeof pageRole>>,
) {
  if (role === undefined) role = await pageRole(user, page);
  const restricted = await restrictedGrants(user, page.id);
  return (row: AccessRow): Role | null =>
    combine(user, role, row, restricted.get(row.id) || []);
}
// The record grants of a database that match this person, by record (only
// records with their own access). Remembered within a request until the
// next write (modules/platform/read-memo.ts): the sidebar, the search and the backlinks
// ask once per database, not once per record or sub-page (#383). Never
// changed once built.
export async function restrictedGrants(user: Identity, pageId: string) {
  return await memoized(`row-grants:${pageId}:${user.id}`, async () => {
    const restricted = new Map<string, RowGrant[]>();
    const grants = await orm
      .select({ row_id: rowGrantsTable.row_id, ...GRANT, role: sql<RowGrant["role"]>`${GRANT.role}` })
      .from(rowGrantsTable)
      .innerJoin(rowsTable, eq(rowsTable.id, rowGrantsTable.row_id))
      .where(
        and(
          eq(rowsTable.page_id, pageId),
          restrictedRows(),
          or(eq(rowGrantsTable.user_id, user.id), inArray(rowGrantsTable.group_id, groupsOf(user.id))),
        ),
      );
    for (const g of grants)
      restricted.set(g.row_id, [...(restricted.get(g.row_id) || []), g]);
    return restricted;
  });
}
// restrictedGrants() for several databases at once: one statement per 500
// databases not yet remembered, remembered under restrictedGrants()' keys
// (the sidebar's records, modules/databases/record-pages.ts recordParents).
// A write while the chunks are read (another request revoking a grant) may
// have changed what an earlier chunk read: then everything is read again,
// and only a lookup with no write in between is answered and remembered.
// After three attempts with writes in between nothing is answered: the
// lookup fails with RightsChangedError (HTTP 503, retried by the caller).
const GRANTS_CHUNK = 500;
const GRANTS_ATTEMPTS = 3;
export async function restrictedGrantsOf(user: Identity, pageIds: Iterable<string>): Promise<Map<string, Map<string, RowGrant[]>>> {
  const ids = new Set(pageIds);
  for (let attempt = 1; attempt <= GRANTS_ATTEMPTS; attempt++) {
    const since = writeGeneration();
    const { out, missing } = await grantsOfOnce(user, ids);
    if (since === writeGeneration()) {
      primeMemo(missing.map((pageId) => [`row-grants:${pageId}:${user.id}`, out.get(pageId)!]), since);
      return out;
    }
  }
  throw new RightsChangedError();
}
async function grantsOfOnce(user: Identity, pageIds: ReadonlySet<string>) {
  const out = new Map<string, Map<string, RowGrant[]>>();
  const missing: string[] = [];
  for (const pageId of pageIds) {
    const known = peekMemo<Map<string, RowGrant[]>>(`row-grants:${pageId}:${user.id}`);
    if (known) out.set(pageId, known);
    else {
      missing.push(pageId);
      out.set(pageId, new Map());
    }
  }
  for (let i = 0; i < missing.length; i += GRANTS_CHUNK) {
    const grants = await orm
      .select({ page_id: rowsTable.page_id, row_id: rowGrantsTable.row_id, ...GRANT, role: sql<RowGrant["role"]>`${GRANT.role}` })
      .from(rowGrantsTable)
      .innerJoin(rowsTable, eq(rowsTable.id, rowGrantsTable.row_id))
      .where(
        and(
          inArray(rowsTable.page_id, missing.slice(i, i + GRANTS_CHUNK)),
          restrictedRows(),
          or(eq(rowGrantsTable.user_id, user.id), inArray(rowGrantsTable.group_id, groupsOf(user.id))),
        ),
      );
    for (const { page_id, row_id, ...g } of grants) {
      const restricted = page_id && out.get(page_id);
      if (!restricted) continue;
      restricted.set(row_id, [...(restricted.get(row_id) || []), g]);
    }
  }
  return { out, missing };
}
// `grants` are the ones matching this person. Also for the roles of all
// pages at once (modules/workspaces/permissions.ts workspaceRoles()).
export function combine(
  user: Identity,
  role: Role | null,
  row: AccessRow,
  grants: RowGrant[],
): Role | null {
  if (!role) return null;
  const access = row.access || "inherit";
  if (access === "inherit" || role === "owner" || row.created_by === user.id)
    return role;
  const granted = grants.some((g) => g.role === "editor")
    ? "editor"
    : grants.length
      ? "viewer"
      : null;
  if (access === "readonly")
    return granted === "editor" ? lower("editor", role) : "viewer";
  return granted ? lower(granted, role) : null;
}
// Role for a record outside the rows table (e.g. in the trash) with its
// stored grants.
export async function roleWithGrants(
  user: Identity,
  page: Page,
  row: AccessRow,
  grants: RowGrant[],
  role?: Role | null,
) {
  const groups = new Set(
    (await groupsOf(user.id)).map((g) => g.group_id),
  );
  return combine(
    user,
    role === undefined ? await pageRole(user, page) : role,
    row,
    grants.filter(
      (g) => g.user_id === user.id || (!!g.group_id && groups.has(g.group_id)),
    ),
  );
}
// The role on a page below a record (#231, pages.parent_row_id): the
// record's role. A record in the trash counts with the access it had
// (its sub-pages wait there with it); a record gone otherwise (replaced by
// a template, an old database version) leaves its pages to the database.
// From the database's stored role (no call's share), as workspaceRoles()
// does: storedPageRole() is kept across requests.
export async function subPageRecordRole(user: Identity, database: Page, rowId: string): Promise<Role | null> {
  return await memoized(`record-role:${database.id}:${rowId}:${user.id}`, async () => {
    const stored = await storedPageRole(user, database);
    const [row] = await orm.select({ ...ACCESS_ROW, page_id: rowsTable.page_id }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1);
    if (row?.page_id === database.id) return (await rowRoleResolver(user, database, stored))(row);
    const [trashed] = await orm
      .select({ payload: rowTrashTable.payload })
      .from(rowTrashTable)
      .where(and(eq(rowTrashTable.id, rowId), eq(rowTrashTable.page_id, database.id)))
      .limit(1);
    if (trashed) {
      const payload: { row: Pick<AccessRow, "access" | "created_by">; grants?: RowGrant[] } = JSON.parse(trashed.payload);
      return await roleWithGrants(
        user,
        database,
        { id: rowId, access: String(payload.row.access || "inherit"), created_by: payload.row.created_by ?? null },
        payload.grants || [],
        stored,
      );
    }
    return stored;
  });
}
export async function rowRole(user: Identity, page: Page, row: AccessRow) {
  return (await rowRoleResolver(user, page))(row);
}

// ---- The roles of all pages of a workspace at once (#383) ----
//
// What pageRole() answers for every page of a workspace (trash, synced
// blocks and all), for one person, in a handful of statements instead of
// a few per page: the person's grants on pages and spaces, the spaces, the
// pages' parents (resolved in memory) and, for pages below records, those
// records with their grants for the person. Must equal pageRole() for
// every page (tests/workspace-roles.test.ts compares them); anything out of
// the ordinary – a parent, a space or a database in another workspace, a
// record in the trash or moved away – is left to pageRole() itself.
//
// `links` keeps what of each page went into its role (parent, space,
// record; shared by everyone's roles of the workspace), so pageRole() takes
// the answer from here only for a page with exactly these – a page changed
// in memory is checked on its own.
type PageLink = Readonly<{ id: string; workspace_id: string; space_id: string | null; parent_id: string | null; parent_row_id: string | null; template_draft: string | null; created_by: string }>;
export type WorkspaceRoles = { readonly roles: ReadonlyMap<string, Role | null>; readonly links: ReadonlyMap<string, PageLink> };
type RecordRow = Pick<typeof rowsTable.$inferSelect, "id" | "page_id" | "access" | "created_by">;
type RecordGrant = { row_id: string; user_id: string; group_id: string; role: "viewer" | "editor" };
const rolesKey = (workspace: string, user: string) => `roles:${workspace}:${user}`;

function knownRole(user: Identity, page: Page | PageLink, known = peekMemo<WorkspaceRoles>(rolesKey(page.workspace_id, user.id))): Role | null | undefined {
  const link = known?.links.get(page.id);
  if (!link || !known!.roles.has(page.id)) return undefined;
  if ((link.parent_id ?? null) !== (page.parent_id ?? null) || (link.space_id ?? null) !== (page.space_id ?? null) || (link.parent_row_id ?? null) !== (page.parent_row_id ?? null)) return undefined;
  return known!.roles.get(page.id)!;
}

// Remembered within a request until the next write (modules/platform/read-memo.ts)
// and across requests while the version "roles" stays
// (modules/platform/cache-versions.ts); pageRole() answers from either.
const kept: typeof globalThis & { flowplanRoles?: VersionedCache<WorkspaceRoles>; flowplanPageLinks?: VersionedCache<ReadonlyMap<string, PageLink>> } = globalThis;
const keptAcross = (kept.flowplanRoles ??= new VersionedCache<WorkspaceRoles>(500));
const keptLinks = (kept.flowplanPageLinks ??= new VersionedCache<ReadonlyMap<string, PageLink>>(50));
const pageLinks = async (workspace: string) =>
  new Map(
    (
      await orm
        .select({
          id: pagesTable.id,
          workspace_id: sql<string>`${pagesTable.workspace_id}`,
          space_id: pagesTable.space_id,
          parent_id: pagesTable.parent_id,
          parent_row_id: pagesTable.parent_row_id,
          template_draft: pagesTable.template_draft,
          created_by: sql<string>`${pagesTable.created_by}`,
        })
        .from(pagesTable)
        .where(eq(pagesTable.workspace_id, workspace))
    ).map((p) => [p.id, Object.freeze(p)]),
  );
export async function workspaceRoles(user: Identity, workspace: string): Promise<WorkspaceRoles> {
  return await memoized(rolesKey(workspace, user.id), async () => {
    if (inTransaction()) return await computeWorkspaceRoles(user, workspace, await pageLinks(workspace));
    const version = await cacheVersion("roles");
    const key = `${workspace}:${user.id}`;
    const kept = keptAcross.get(key, version);
    if (kept) return kept;
    let links = keptLinks.get(workspace, version);
    if (!links) keptLinks.set(workspace, version, (links = await pageLinks(workspace)));
    const roles = await computeWorkspaceRoles(user, workspace, links);
    keptAcross.set(key, version, roles);
    return roles;
  });
}
// Runs fn – reads that check rights and show what they allow, e.g. the
// bootstrap – so that nothing read in it is shown under rights that ended
// before it was read. Within a request the rights are remembered (read
// memo, up to a second), and a change by another process (an instance of a
// cluster, a script) does not empty that memo: a check could answer from
// rights read before a title written after they ended. The version "roles"
// (modules/platform/cache-versions.ts) moves with every change of rights,
// by any process: when it moved while fn ran, fn runs again remembering
// nothing, each check reading the rights of its moment. A value fn kept
// itself (the bootstrap's guest flag) may be outdated as well, so only a
// pass with no change of rights from start to end is answered – up to
// three passes, then RightsChangedError (HTTP 503: the app retries it, the
// SSR start page offers to load again). A RightsChangedError from inside fn
// (restrictedGrantsOf) counts as such a pass.
const STEADY_PASSES = 3;
export class RightsChangedError extends HttpError {
  constructor() {
    super(503, "Die Rechte haben sich gerade geändert. Bitte erneut versuchen.");
  }
}
export async function withSteadyRights<T>(fn: () => Promise<T>): Promise<T> {
  for (let pass = 1; pass <= STEADY_PASSES; pass++) {
    const before = await readCacheVersion("roles");
    let value: T;
    try {
      // The first pass with the memo of the request (when there is one).
      value = pass === 1 ? (inReadMemo() ? await withOwnReadMemo(fn) : await fn()) : await withOwnReadMemo(fn, false);
    } catch (error) {
      if (error instanceof RightsChangedError) continue;
      throw error;
    }
    if ((await readCacheVersion("roles")) === before) return value;
  }
  throw new RightsChangedError();
}
// The roles kept from an earlier request, when still current; never
// computed here (one page is cheaper to check on its own).
async function keptRoles(user: Identity, workspace: string): Promise<WorkspaceRoles | undefined> {
  // Only within a request (a read memo in place): elsewhere the version
  // would be read again for every page.
  if (inTransaction() || !keptAcross.size || !inReadMemo()) return undefined;
  const version = await cacheVersion("roles");
  const kept = keptAcross.get(`${workspace}:${user.id}`, version);
  // For the rest of the request as if computed in it.
  if (kept) await memoized(rolesKey(workspace, user.id), () => kept);
  return kept;
}

// `links`: every page of the workspace with its place (pageLinks()).
async function computeWorkspaceRoles(user: Identity, workspace: string, links: ReadonlyMap<string, PageLink>): Promise<WorkspaceRoles> {
  const pages = [...links.values()];
  const out = new Map<string, Role | null>();
  const membership = await memberRole(user, workspace);
  if (!membership) {
    for (const p of pages) out.set(p.id, null);
    return { roles: out, links };
  }
  const guest = await isGuest(user, workspace);
  const spaces = new Map((await all<Space>("SELECT * FROM spaces WHERE workspace_id=?", workspace)).map((s) => [s.id, s]));
  const pageGrant = new Map<string, Role>(),
    spaceGrant = new Map<string, Role>();
  const gr = grantsTable;
  for (const g of await orm
    .select({ resource_id: sql<string>`${gr.resource_id}`, resource_kind: gr.resource_kind, role: sql<Role>`${gr.role}` })
    .from(gr)
    .where(and(eq(gr.workspace_id, workspace), sql`${gr.resource_kind} in ('page', 'space')`, or(eq(gr.user_id, user.id), inArray(gr.group_id, groupsOf(user.id)))))) {
    const best = g.resource_kind === "page" ? pageGrant : spaceGrant;
    const had = best.get(g.resource_id);
    if (!had || rank[g.role] > rank[had]) best.set(g.resource_id, g.role);
  }
  // The records pages sit below, with the person's grants on those with
  // their own access (as modules/record-access/row-access.ts restrictedGrants() reads them).
  const records = new Map<string, RecordRow>(),
    recordGrants = new Map<string, RecordGrant[]>();
  if (pages.some((p) => p.parent_row_id)) {
    const below = () => orm.select({ parent_row_id: pagesTable.parent_row_id }).from(pagesTable).where(and(eq(pagesTable.workspace_id, workspace), isNotNull(pagesTable.parent_row_id)));
    for (const r of await orm
      .select({ id: rowsTable.id, page_id: rowsTable.page_id, access: rowsTable.access, created_by: rowsTable.created_by })
      .from(rowsTable)
      .where(inArray(rowsTable.id, below())))
      records.set(r.id, r);
    const rg = rowGrantsTable;
    for (const g of await orm
      .select({ row_id: rg.row_id, user_id: rg.user_id, group_id: rg.group_id, role: sql<RecordGrant["role"]>`${rg.role}` })
      .from(rg)
      .innerJoin(rowsTable, eq(rowsTable.id, rg.row_id))
      .where(and(restrictedRows(), inArray(rowsTable.id, below()), or(eq(rg.user_id, user.id), inArray(rg.group_id, groupsOf(user.id))))))
      recordGrants.set(g.row_id, [...(recordGrants.get(g.row_id) || []), g]);
  }
  const byId = links;
  const capped = (granted: Role) => (rank[granted] < rank[membership] ? granted : membership);
  // As spaceRole(), with the parents of sub-spaces (#818) from `spaces`.
  const ofSpace = (space: Space, depth = 0): Role | null => {
    if (space.deleted_at) return null;
    if (space.parent_id) {
      const parent = depth < SUBSPACE_LOOKUP ? spaces.get(space.parent_id) : undefined;
      if (!parent) return null;
      const above = ofSpace(parent, depth + 1);
      if (space.visibility === "team") return above;
      for (let s: Space | undefined = parent, d = depth + 1; s; s = s.parent_id ? spaces.get(s.parent_id) : undefined, d++)
        if (s.deleted_at || d >= SUBSPACE_LOOKUP || (s.parent_id && !spaces.has(s.parent_id))) return null;
    }
    if (space.owner_id === user.id) return membership;
    const granted = spaceGrant.get(space.id);
    if (granted) return capped(granted);
    return space.visibility === "team" && !guest ? membership : null;
  };
  // undefined: not decided here – pageRole() decides.
  const decided = new Map<string, Role | null | undefined>();
  const busy = new Set<string>();
  const roleOf = (p: PageLink): Role | null | undefined => {
    if (decided.has(p.id)) return decided.get(p.id);
    if (busy.has(p.id)) return undefined;
    busy.add(p.id);
    const role = decide(p);
    busy.delete(p.id);
    decided.set(p.id, role);
    return role;
  };
  // The steps of pageRole(), on the rows above.
  function decide(p: PageLink): Role | null | undefined {
    if (!p.space_id || othersDraft(user, p)) return null;
    const space = spaces.get(p.space_id);
    if (!space) return undefined;
    if (space.deleted_at) return null;
    const direct = pageGrant.get(p.id);
    if (direct) return capped(direct);
    const seen = new Set<string>();
    let current = p;
    while (current.parent_id) {
      if (seen.has(current.id)) return null;
      seen.add(current.id);
      const parent = byId.get(current.parent_id);
      if (!parent) return undefined;
      // Below a record: the record's role (subPageRecordRole() below);
      // one in the trash or moved away is left to it.
      if (current.parent_row_id) {
        const row = records.get(current.parent_row_id);
        if (!row || row.page_id !== parent.id) return undefined;
        const role = roleOf(parent);
        return role === undefined ? undefined : combine(user, role, row, recordGrants.get(row.id) || []);
      }
      current = parent;
      if (othersDraft(user, current)) return null;
      const inherited = pageGrant.get(current.id);
      if (inherited) return capped(inherited);
    }
    return ofSpace(space);
  }
  for (const p of pages) {
    const role = roleOf(p);
    out.set(p.id, role === undefined ? await storedPageRole(user, p) : role);
  }
  return { roles: out, links };
}
