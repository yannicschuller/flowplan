import { z } from "zod";
import { all, one, run, audit } from "./db";
import { HttpError } from "./auth";
import { pageRole, requirePage } from "./permissions";
import { memoized } from "./read-memo";
import { rowAccessModes, type RowAccessMode } from "./row-access-modes";
import { hiddenFieldsFor, stripCells } from "./field-access";
import type { Identity, Page, Role } from "./types";

// Record permissions on top of the database page role. "readonly" records
// are changed only by their managers and editor grants, "private" records
// are seen only by managers and grants. Managers are the page owners and
// whoever created the record. Grants never exceed the database page role.
export type RowGrant = {
  user_id: string;
  group_id: string;
  role: "viewer" | "editor";
};
type AccessRow = { id: string; access?: string; created_by?: string | null };
const rank: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };
const lower = (a: Role, b: Role) => (rank[a] < rank[b] ? a : b);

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
// next write (lib/read-memo.ts): the sidebar, the search and the backlinks
// ask once per database, not once per record or sub-page (#383). Never
// changed once built.
export async function restrictedGrants(user: Identity, pageId: string) {
  return await memoized(`row-grants:${pageId}:${user.id}`, async () => {
    const restricted = new Map<string, RowGrant[]>();
    for (const g of await all<RowGrant & { row_id: string }>(
      `SELECT g.row_id,g.user_id,g.group_id,g.role FROM row_grants g JOIN rows r ON r.id=g.row_id
       WHERE r.page_id=? AND r.access<>'inherit' AND (g.user_id=? OR g.group_id IN (SELECT group_id FROM group_members WHERE user_id=?))`,
      pageId,
      user.id,
      user.id,
    ))
      restricted.set(g.row_id, [...(restricted.get(g.row_id) || []), g]);
    return restricted;
  });
}
// `grants` are the ones matching this person. Also for the roles of all
// pages at once (lib/permissions.ts workspaceRoles()).
export function combine(
  user: Identity,
  role: Role | null,
  row: AccessRow,
  grants: RowGrant[],
): Role | null {
  if (!role) return null;
  const access = (row.access || "inherit") as RowAccessMode;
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
) {
  const groups = new Set(
    (await all<{ group_id: string }>(
      "SELECT group_id FROM group_members WHERE user_id=?",
      user.id,
    )).map((g) => g.group_id),
  );
  return combine(
    user,
    await pageRole(user, page),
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
export async function subPageRecordRole(user: Identity, database: Page, rowId: string): Promise<Role | null> {
  return await memoized(`record-role:${database.id}:${rowId}:${user.id}`, async () => {
    const row = await one<AccessRow & { page_id: string }>("SELECT id,page_id,access,created_by FROM rows WHERE id=?", rowId);
    if (row?.page_id === database.id) return await rowRole(user, database, row);
    const trashed = await one<{ payload: string }>("SELECT payload FROM row_trash WHERE id=? AND page_id=?", rowId, database.id);
    if (trashed) {
      const payload = JSON.parse(trashed.payload) as { row: Record<string, unknown>; grants?: RowGrant[] };
      return await roleWithGrants(
        user,
        database,
        { id: rowId, access: String(payload.row.access || "inherit"), created_by: (payload.row.created_by as string | null) ?? null },
        payload.grants || [],
      );
    }
    return await pageRole(user, database);
  });
}
export async function rowRole(user: Identity, page: Page, row: AccessRow) {
  return (await rowRoleResolver(user, page))(row);
}
// Rows a person may see, each with the role they have on it, without the
// cells of properties hidden from them (lib/field-access.ts).
export async function visibleRows<T extends AccessRow>(
  user: Identity,
  page: Page,
  rows: T[],
) {
  const role = await pageRole(user, page);
  const resolve = await rowRoleResolver(user, page, role);
  const shown = rows.flatMap((r) => {
    const rowRole = resolve(r);
    return rowRole ? [{ ...r, role: rowRole }] : [];
  });
  if (!shown.some((r) => "cells" in r)) return shown;
  const hidden = await hiddenFieldsFor(user, page, undefined, role);
  return hidden.size
    ? shown.map((r) => ("cells" in r ? { ...r, cells: stripCells((r as { cells: unknown }).cells, hidden) } : r))
    : shown;
}
// Ids of records hidden from a person in a database (for filters in queries).
export async function hiddenRowIds(user: Identity, page: Page) {
  const resolve = await rowRoleResolver(user, page);
  return new Set(
    (await all<AccessRow>(
      // (access<>'inherit' as well: the partial index rows_restricted.)
      "SELECT id,access,created_by FROM rows WHERE page_id=? AND access<>'inherit' AND access='private'",
      page.id,
    ))
      .filter((r) => !resolve(r))
      .map((r) => r.id),
  );
}
export async function assertRowAccess(
  user: Identity,
  page: Page,
  row: AccessRow,
  write: boolean,
) {
  const role = await rowRole(user, page, row);
  if (!role) throw new HttpError(404, "Datensatz nicht gefunden.");
  if (write && rank[role] < 2)
    throw new HttpError(403, "Dieser Eintrag ist für dich schreibgeschützt.");
  return role;
}
export async function assertRowsWritable(
  user: Identity,
  page: Page,
  rowIds: Iterable<string>,
) {
  const resolve = await rowRoleResolver(user, page);
  for (const rowId of rowIds) {
    const row = await one<AccessRow>(
      "SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?",
      rowId,
      page.id,
    );
    if (!row) continue;
    const role = resolve(row);
    if (!role) throw new HttpError(404, "Datensatz nicht gefunden.");
    if (rank[role] < 2)
      throw new HttpError(403, "Dieser Eintrag ist für dich schreibgeschützt.");
  }
}
export async function rowGrants(rowId: string) {
  return await all<RowGrant>(
    "SELECT user_id,group_id,role FROM row_grants WHERE row_id=? ORDER BY user_id,group_id",
    rowId,
  );
}
export async function canManageRow(user: Identity, page: Page, row: AccessRow) {
  const role = await pageRole(user, page);
  return role === "owner" || (role === "editor" && row.created_by === user.id);
}
const accessInput = z.object({
  pageId: z.string().uuid(),
  rowId: z.string().uuid(),
  access: z.enum(rowAccessModes),
  grants: z
    .array(
      z.object({
        userId: z.string().uuid().optional(),
        groupId: z.string().uuid().optional(),
        role: z.enum(["viewer", "editor"]),
      }),
    )
    .max(200),
});
export async function setRowAccess(user: Identity, raw: unknown) {
  const b = accessInput.parse(raw);
  const page = await requirePage(user, b.pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  const row = await one<AccessRow>(
    "SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?",
    b.rowId,
    page.id,
  );
  if (!row) throw new HttpError(404, "Datensatz nicht gefunden.");
  if (!(await canManageRow(user, page, row)))
    throw new HttpError(
      403,
      "Nur Besitzer der Datenbank und wer den Eintrag erstellt hat, ändern seine Rechte.",
    );
  const seen = new Set<string>();
  for (const g of b.grants) {
    if (!!g.userId === !!g.groupId)
      throw new HttpError(400, "Mitglied oder Gruppe erforderlich.");
    const key = g.userId ? `u:${g.userId}` : `g:${g.groupId}`;
    if (seen.has(key)) throw new HttpError(400, "Doppelte Freigabe.");
    seen.add(key);
    if (
      g.userId &&
      !(await one(
        "SELECT 1 FROM members WHERE workspace_id=? AND user_id=?",
        page.workspace_id,
        g.userId,
      ))
    )
      throw new HttpError(400, "Mitglied fehlt.");
    if (
      g.groupId &&
      !(await one(
        "SELECT 1 FROM groups WHERE id=? AND workspace_id=?",
        g.groupId,
        page.workspace_id,
      ))
    )
      throw new HttpError(400, "Gruppe fehlt.");
  }
  await run("UPDATE rows SET access=? WHERE id=?", b.access, row.id);
  await run("DELETE FROM row_grants WHERE row_id=?", row.id);
  for (const g of b.grants)
    await run(
      "INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,?,?)",
      row.id,
      g.userId || "",
      g.groupId || "",
      g.role,
    );
  await audit(user.id, "row.access", page.id, `${row.id}:${b.access}`);
  return { access: b.access, grants: await rowGrants(row.id) };
}
