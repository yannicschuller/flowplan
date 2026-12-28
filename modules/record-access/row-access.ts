import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { rowGrantsTable } from "@/modules/platform/db-schema/row-grants";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { membersTable } from "@/modules/platform/db-schema/members";
import { restrictedRows } from "./record-access-indexes";
import { HttpError } from "@/modules/platform/http-error";
import { ACCESS_ROW, GRANT, pageRole, rank, requirePage, rowRole, rowRoleResolver, type AccessRow, type RowGrant } from "@/modules/workspaces/permissions";
import { rowAccessModes } from "@/modules/shared/row-access-modes";
// The record's role (modules/workspaces/permissions.ts: pageRole() needs it
// for pages below a record) – re-exported for the importers that named it here.
export { combine, restrictedGrants, restrictedGrantsOf, roleWithGrants, subPageRecordRole } from "@/modules/workspaces/permissions";
export { rowRole, rowRoleResolver, type RowGrant };
import { hiddenFieldsFor, stripCells } from "./field-access";
import type { Identity, Page } from "@/modules/shared/types";

// Record permissions on top of the database page role. "readonly" records
// are changed only by their managers and editor grants, "private" records
// are seen only by managers and grants. Managers are the page owners and
// whoever created the record. Grants never exceed the database page role.
// A record of the database.
const rowIn = async (rowId: string, pageId: string): Promise<AccessRow | undefined> =>
  (await orm.select(ACCESS_ROW).from(rowsTable).where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, pageId))).limit(1))[0];
// Rows a person may see, each with the role they have on it, without the
// cells of properties hidden from them (modules/record-access/field-access.ts).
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
    ? shown.map((r) => ("cells" in r ? { ...r, cells: stripCells(r.cells, hidden) } : r))
    : shown;
}
// Ids of records hidden from a person in a database (for filters in queries).
export async function hiddenRowIds(user: Identity, page: Page) {
  const resolve = await rowRoleResolver(user, page);
  return new Set(
    (await orm
      .select(ACCESS_ROW)
      .from(rowsTable)
      // (access<>'inherit' as well: the partial index rows_restricted.)
      .where(and(eq(rowsTable.page_id, page.id), restrictedRows(), eq(rowsTable.access, "private"))))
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
    const row = await rowIn(rowId, page.id);
    if (!row) continue;
    const role = resolve(row);
    if (!role) throw new HttpError(404, "Datensatz nicht gefunden.");
    if (rank[role] < 2)
      throw new HttpError(403, "Dieser Eintrag ist für dich schreibgeschützt.");
  }
}
export async function rowGrants(rowId: string) {
  return await orm
    .select({ ...GRANT, role: sql<RowGrant["role"]>`${GRANT.role}` })
    .from(rowGrantsTable)
    .where(eq(rowGrantsTable.row_id, rowId))
    .orderBy(rowGrantsTable.user_id, rowGrantsTable.group_id);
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
export async function setRowAccess(user: Identity, raw: Parameters<typeof accessInput.parse>[0]) {
  const b = accessInput.parse(raw);
  const page = await requirePage(user, b.pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  const row = await rowIn(b.rowId, page.id);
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
      !(await orm
        .select({ one: sql`1` })
        .from(membersTable)
        .where(and(eq(membersTable.workspace_id, page.workspace_id), eq(membersTable.user_id, g.userId)))
        .limit(1)).length
    )
      throw new HttpError(400, "Mitglied fehlt.");
    if (
      g.groupId &&
      !(await orm
        .select({ one: sql`1` })
        .from(groupsTable)
        .where(and(eq(groupsTable.id, g.groupId), eq(groupsTable.workspace_id, page.workspace_id)))
        .limit(1)).length
    )
      throw new HttpError(400, "Gruppe fehlt.");
  }
  await orm.update(rowsTable).set({ access: b.access }).where(eq(rowsTable.id, row.id));
  await orm.delete(rowGrantsTable).where(eq(rowGrantsTable.row_id, row.id));
  for (const g of b.grants)
    await orm.insert(rowGrantsTable).values({ row_id: row.id, user_id: g.userId || "", group_id: g.groupId || "", role: g.role });
  await audit(user.id, "row.access", page.id, `${row.id}:${b.access}`);
  return { access: b.access, grants: await rowGrants(row.id) };
}
