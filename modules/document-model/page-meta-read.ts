import type { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import { and, asc, desc, eq, sql as q } from "drizzle-orm";
import { all } from "@/modules/platform/db";
import { db, type Dialect } from "@/modules/platform/db-driver";
import { orm } from "@/modules/platform/orm";
import { pageEditsTable } from "@/modules/platform/db-schema/page-edits";
import { pagePropertyValuesTable } from "@/modules/platform/db-schema/page-property-values";
import { pageTagLinksTable } from "@/modules/platform/db-schema/page-tag-links";
import { pageTagsTable } from "@/modules/platform/db-schema/page-tags";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import {
  PAGE_TAG_COLORS,
  isEmptyValue,
  type PageInfo,
  type PageMeta,
  type PagePropertyDef,
  type PagePropertyType,
  type PageTag,
} from "./page-properties";
import { cleanTagIcon } from "@/modules/document-model/tag-look";

// The SQL dialect of this instance (modules/platform/db-driver/dialect.ts).
const d = () => db.dialect;

const tg = pageTagsTable,
  tl = pageTagLinksTable,
  pv = pagePropertyValuesTable;

export type TagRow = { id: string; workspace_id: string; space_id: string | null; name: string; color: string; position: number; color_auto?: number | null; icon?: string | null };
export type DefRow = { id: string; workspace_id: string; space_id: string | null; name: string; type: PagePropertyType; options: string; position: number };

export const asTag = (t: TagRow): PageTag => ({
  id: t.id,
  name: t.name,
  color: isOneOf(PAGE_TAG_COLORS, t.color) ? t.color : "gray",
  position: t.position,
  spaceId: t.space_id ?? null,
  ...(!!t.icon && !!cleanTagIcon(t.icon) && { icon: t.icon }),
});
export const asDef = (d: DefRow): PagePropertyDef => ({
  id: d.id,
  spaceId: d.space_id ?? null,
  name: d.name,
  type: d.type,
  options: (() => {
    try {
      const list = JSON.parse(d.options);
      return Array.isArray(list) ? list.map(String) : [];
    } catch {
      return [];
    }
  })(),
  position: d.position,
});

// Every tag or definition of the workspace, of all scopes.
// Raw (here, in contextTags/contextProperties and listTags): ORDER BY the
// dialect's case-insensitive name (d().nocase) over whole rows.
export async function workspaceTags(workspaceId: string): Promise<PageTag[]> {
  return (await all<TagRow>(`SELECT * FROM page_tags WHERE workspace_id=? ORDER BY position,${d().nocase("name")}`, workspaceId)).map(asTag);
}
export async function workspaceProperties(workspaceId: string): Promise<PagePropertyDef[]> {
  return (await all<DefRow>(`SELECT * FROM page_property_defs WHERE workspace_id=? ORDER BY position,${d().nocase("name")}`, workspaceId)).map(asDef);
}
// Those a page of `spaceId` uses: the workspace's and its space's (#136).
// null: only the workspace's.
export async function contextTags(workspaceId: string, spaceId: string | null): Promise<PageTag[]> {
  return (await all<TagRow>(
    `SELECT * FROM page_tags WHERE workspace_id=? AND (space_id IS NULL OR space_id=?) ORDER BY position,${d().nocase("name")}`,
    workspaceId,
    spaceId,
  )).map(asTag);
}
export async function contextProperties(workspaceId: string, spaceId: string | null): Promise<PagePropertyDef[]> {
  return (await all<DefRow>(
    `SELECT * FROM page_property_defs WHERE workspace_id=? AND (space_id IS NULL OR space_id=?) ORDER BY position,${d().nocase("name")}`,
    workspaceId,
    spaceId,
  )).map(asDef);
}

export function storedValue(raw: string): z.JSONType {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
export async function pageInfo(pageId: string): Promise<PageInfo> {
  const [page] = await orm
    .select({
      // Pages from before schema 82 have no created_at: their first version
      // or, without one, their last change.
      // "pages"."id" named in full: a select over one table renders its
      // columns without the table, and a bare "id" would be the snapshot's.
      created_at: q<string | null>`coalesce(${pagesTable.created_at},(select min(${snapshotsTable.created_at}) from ${snapshotsTable} where ${snapshotsTable.page_id} = "pages"."id"),${pagesTable.updated_at})`,
      created_by: pagesTable.created_by,
      updated_at: pagesTable.updated_at,
    })
    .from(pagesTable)
    .where(eq(pagesTable.id, pageId))
    .limit(1);
  const [editor] = await orm.select({ user_id: pageEditsTable.user_id }).from(pageEditsTable).where(eq(pageEditsTable.page_id, pageId)).orderBy(desc(pageEditsTable.at)).limit(1);
  return {
    createdAt: page?.created_at ?? null,
    createdBy: page?.created_by ?? null,
    updatedAt: page?.updated_at ?? null,
    updatedBy: editor?.user_id ?? page?.created_by ?? null,
  };
}
// The tags and values of a page (no permission check: the caller read it).
export async function pageMeta(pageId: string): Promise<PageMeta> {
  return {
    tags: (
      await orm.select({ tag_id: tl.tag_id }).from(tl).innerJoin(tg, eq(tg.id, tl.tag_id)).where(eq(tl.page_id, pageId)).orderBy(asc(tl.position), asc(tg.position))
    ).map((l) => l.tag_id),
    values: Object.fromEntries(
      (await orm.select({ property_id: pv.property_id, value: pv.value }).from(pv).where(eq(pv.page_id, pageId))).map((v) => [
        v.property_id,
        storedValue(v.value),
      ]),
    ),
    info: await pageInfo(pageId),
  };
}

export async function setPageValue(pageId: string, propertyId: string, value: PageMeta["values"][string]) {
  if (value === null || isEmptyValue(value)) await orm.delete(pv).where(and(eq(pv.page_id, pageId), eq(pv.property_id, propertyId)));
  else
    await orm
      .insert(pv)
      .values({ page_id: pageId, property_id: propertyId, value: JSON.stringify(value) })
      .onConflictDoUpdate({ target: [pv.page_id, pv.property_id], set: { value: q`excluded.value` } });
}

const tagOrder = (d: Dialect) => `ORDER BY position,${d.nocase("name")}`;
// The tags of a workspace (spaceId undefined: every scope), or of a page's
// context (the workspace's and those of `spaceId`; null: the workspace's).
export async function listTags(workspaceId: string, spaceId?: string | null): Promise<PageTag[]> {
  const rows =
    spaceId === undefined
      ? await db.all<TagRow>(`SELECT * FROM page_tags WHERE workspace_id=? ${tagOrder(db.dialect)}`, workspaceId)
      : await db.all<TagRow>(`SELECT * FROM page_tags WHERE workspace_id=? AND (space_id IS NULL OR space_id=?) ${tagOrder(db.dialect)}`, workspaceId, spaceId);
  return rows.map(asTag);
}

