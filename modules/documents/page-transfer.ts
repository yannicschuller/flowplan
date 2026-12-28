// Moving pages into another workspace. The pages keep their ids (links keep
// working); everything tied to the old workspace is checked or cleaned up.
// Runs inside the command transaction.
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { z } from "zod";
import { and, desc, eq, inArray, isNotNull, ne, notInArray, or, sql } from "drizzle-orm";
import { audit, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiAccessRulesTable } from "@/modules/platform/db-schema/ai-access-rules";
import { aiBlocksTable } from "@/modules/platform/db-schema/ai-blocks";
import { aiEmbeddingsTable } from "@/modules/platform/db-schema/ai-embeddings";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { favoritesTable } from "@/modules/platform/db-schema/favorites";
import { fileVersionsTable } from "@/modules/platform/db-schema/file-versions";
import { filesTable } from "@/modules/platform/db-schema/files";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowFavoritesTable } from "@/modules/platform/db-schema/row-favorites";
import { rowGrantsTable } from "@/modules/platform/db-schema/row-grants";
import { rowTrashTable } from "@/modules/platform/db-schema/row-trash";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { todayFavoritesTable } from "@/modules/platform/db-schema/today-favorites";
import { HttpError } from "@/modules/platform/http-error";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { hasFieldAccess } from "@/modules/record-access/field-access";
import { pageRole } from "@/modules/workspaces/permissions";
import { versionHtml } from "@/modules/document-model/version-payload";
import type { Field, Identity, Page } from "@/modules/shared/types";

// In the other workspace the rights of whoever moves the pages may be
// higher than here, and groups and people of this one no longer count. So a
// database with properties or records only some people may read or change
// leaves its workspace only with an owner – as for restoring a version
// (modules/api/api.ts snapshot.restore). Records in the trash and saved versions
// come along and count too; so do pages of the subtree in the trash.
async function assertMayCarry(user: Identity, ids: string[]) {
  for (const pageId of ids) {
    // Raw: the whole page goes to pageRole.
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND kind='database'", pageId);
    if (!page || (await pageRole(user, page)) === "owner") continue;
    if (await hasOwnRights(pageId))
      throw new HttpError(403, `„${page.title || "Datenbank"}“ enthält Eigenschaften oder Einträge mit eigenen Rechten. Nur Besitzer verschieben sie in einen anderen Arbeitsbereich.`);
  }
}
// Only what names access is read; anything else of a stored state may be old or incomplete.
const fieldList = z.custom<Pick<Field, "access">[]>((value) => Array.isArray(value)).catch([]);
const storedRow = z.looseObject({ access: z.string().optional().catch(undefined) });
const trashedRecord = z.looseObject({ row: storedRow.optional().catch(undefined) });
const storedDatabase = z.looseObject({
  database: z.looseObject({ fields: fieldList }).optional().catch(undefined),
  rows: z.array(storedRow.catch({})).catch([]),
});
const ownAccess = (access: string | undefined) => !!access && access !== "inherit";
async function hasOwnRights(pageId: string) {
  const [stored] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  if (hasFieldAccess(fieldList.parse(JSON.parse(stored?.fields || "[]")))) return true;
  if ((await orm.select({ id: rowsTable.id }).from(rowsTable).where(and(eq(rowsTable.page_id, pageId), ne(rowsTable.access, "inherit"))).limit(1)).length) return true;
  for (const { id } of await orm.select({ id: rowTrashTable.id }).from(rowTrashTable).where(eq(rowTrashTable.page_id, pageId))) {
    const [trashed] = await orm.select({ payload: rowTrashTable.payload }).from(rowTrashTable).where(eq(rowTrashTable.id, id)).limit(1);
    if (trashed && ownAccess(trashedRecord.parse(JSON.parse(trashed.payload)).row?.access)) return true;
  }
  // One version at a time (each may hold many records), and parsed only
  // when it names any access at all.
  for (const { id } of await orm.select({ id: snapshotsTable.id }).from(snapshotsTable).where(eq(snapshotsTable.page_id, pageId)).orderBy(desc(snapshotsTable.created_at))) {
    const [version] = await orm.select({ html: snapshotsTable.html, html_gzip: snapshotsTable.html_gzip }).from(snapshotsTable).where(eq(snapshotsTable.id, id)).limit(1);
    const json = version ? versionHtml(version) : "";
    if (!/"access"\s*:\s*(?:\{|"(?!inherit"|"))/.test(json)) continue;
    const data = storedDatabase.parse(JSON.parse(json));
    if (hasFieldAccess(data.database?.fields ?? []) || data.rows.some((row) => ownAccess(row.access))) return true;
  }
  return false;
}

export async function transferPages(
  user: Identity,
  ids: string[],
  fromWorkspace: string,
  toWorkspace: string,
) {
  await assertMayCarry(user, ids);
  const moving = new Set(ids);
  // Relations would point across workspaces: refuse instead of losing them.
  for (const db of await orm
    .select({ page_id: databasesTable.page_id, title: pagesTable.title, fields: databasesTable.fields })
    .from(databasesTable)
    .innerJoin(pagesTable, eq(pagesTable.id, databasesTable.page_id))
    .where(eq(pagesTable.workspace_id, fromWorkspace))) {
    for (const field of storedFieldsSchema.parse(JSON.parse(db.fields))) {
      if (field.type !== "relation" || !field.relationPage) continue;
      if (moving.has(db.page_id) !== moving.has(field.relationPage)) {
        const inside = moving.has(db.page_id)
          ? db.title
          : (await orm.select({ title: pagesTable.title }).from(pagesTable).where(eq(pagesTable.id, field.relationPage)).limit(1))[0]?.title;
        throw new HttpError(
          409,
          `„${inside || "Datenbank"}“ ist über die Eigenschaft „${field.name}“ mit einer Datenbank verknüpft, die nicht mitverschoben wird. Löse die Relation, bevor du in einen anderen Arbeitsbereich verschiebst.`,
        );
      }
    }
  }
  // The files come along into the other workspace's quota, with their
  // earlier versions (#1659).
  const versionBytes = Number(
    (await orm
      .select({ n: sql<number>`coalesce(sum(${fileVersionsTable.size}),0)` })
      .from(fileVersionsTable)
      .innerJoin(filesTable, eq(filesTable.id, fileVersionsTable.file_id))
      .where(inArray(filesTable.page_id, ids)))[0]?.n || 0,
  );
  const bytes = Number(
    (await orm
      .select({ n: sql<number>`coalesce(sum(${filesTable.size}),0)` })
      .from(filesTable)
      .where(inArray(filesTable.page_id, ids)))[0]?.n || 0,
  );
  await enforceQuota(toWorkspace, bytes + versionBytes);

  const member = () => orm.select({ user_id: membersTable.user_id }).from(membersTable).where(eq(membersTable.workspace_id, toWorkspace));
  const group = () => orm.select({ id: groupsTable.id }).from(groupsTable).where(eq(groupsTable.workspace_id, toWorkspace));
  // Rights for groups of the old workspace and for people who are not in
  // the new one no longer apply.
  const g = grantsTable;
  await orm
    .delete(g)
    .where(
      and(
        inArray(g.resource_id, ids),
        or(
          and(isNotNull(g.group_id), ne(g.group_id, ""), notInArray(g.group_id, group())),
          and(isNotNull(g.user_id), ne(g.user_id, ""), notInArray(g.user_id, member())),
        ),
      ),
    );
  const rg = rowGrantsTable;
  await orm
    .delete(rg)
    .where(
      and(
        inArray(rg.row_id, orm.select({ id: rowsTable.id }).from(rowsTable).where(inArray(rowsTable.page_id, ids))),
        or(and(ne(rg.group_id, ""), notInArray(rg.group_id, group())), and(ne(rg.user_id, ""), notInArray(rg.user_id, member()))),
      ),
    );
  await orm.delete(favoritesTable).where(and(inArray(favoritesTable.page_id, ids), notInArray(favoritesTable.user_id, member())));
  await orm.delete(rowFavoritesTable).where(and(inArray(rowFavoritesTable.page_id, ids), notInArray(rowFavoritesTable.user_id, member())));
  await orm.delete(todayFavoritesTable).where(and(inArray(todayFavoritesTable.page_id, ids), notInArray(todayFavoritesTable.user_id, member())));
  await orm.update(pagesTable).set({ workspace_id: toWorkspace }).where(inArray(pagesTable.id, ids));
  // The rights that remain belong to the pages in their new workspace.
  await orm
    .update(g)
    .set({ workspace_id: toWorkspace })
    .where(and(eq(g.resource_kind, "page"), inArray(g.resource_id, ids)));
  // Stored vectors of the pages and their records (semantic search) follow.
  await orm.update(aiEmbeddingsTable).set({ workspace_id: toWorkspace }).where(inArray(aiEmbeddingsTable.page_id, ids));
  // "Für KI gesperrt" and personal AI rules on the moved pages keep applying
  // in the new workspace (modules/ai/access.ts lists them per workspace).
  await orm.update(aiBlocksTable).set({ workspace_id: toWorkspace }).where(inArray(aiBlocksTable.target_id, ids));
  await orm.update(aiAccessRulesTable).set({ workspace_id: toWorkspace }).where(inArray(aiAccessRulesTable.target_id, ids));
  // Tasks of the documents ("Meine Aufgaben") and trashed records of the
  // databases are listed per workspace as well.
  await orm.update(docTasksTable).set({ workspace_id: toWorkspace }).where(inArray(docTasksTable.page_id, ids));
  await orm.update(rowTrashTable).set({ workspace_id: toWorkspace }).where(inArray(rowTrashTable.page_id, ids));
  await audit(user.id, "page.transfer", ids[0], toWorkspace);
}
