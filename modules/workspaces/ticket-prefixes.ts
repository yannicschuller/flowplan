// The ticket prefixes of a workspace's databases and the free prefix a copied
// or restored database claims: cut verbatim out of
// modules/database-model/ticket-refs.ts, which re-exports both, so that
// restoring a space (./workspace-lifecycle.ts) need not import the
// database model above it.
import { and, eq, isNull, like, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import type { Field } from "@/modules/shared/types";

// A copied or restored database whose prefix another live database already
// uses gets a free one (WEB → WEB2, WEB3, …), so prefixes stay unique.
export async function claimTicketPrefix(pageId: string) {
  const [page] = await orm
    .select({ workspace_id: pagesTable.workspace_id, fields: databasesTable.fields })
    .from(pagesTable)
    .innerJoin(databasesTable, eq(databasesTable.page_id, pagesTable.id))
    .where(and(eq(pagesTable.id, pageId), isNull(pagesTable.deleted_at)))
    .limit(1);
  if (!page) return;
  const fields: Field[] = JSON.parse(page.fields);
  const field = fields.find((f) => f.type === "id" && f.prefix);
  if (!field || page.workspace_id === null) return;
  const taken = new Set((await prefixes(page.workspace_id)).filter((p) => p.pageId !== pageId).map((p) => p.prefix));
  if (!taken.has(field.prefix!)) return;
  const base = field.prefix!.replace(/\d+$/, "");
  let n = 2,
    prefix = "";
  do prefix = base.slice(0, 10 - String(n).length) + n++;
  while (taken.has(prefix));
  await orm
    .update(databasesTable)
    .set({ fields: JSON.stringify(fields.map((f) => (f === field ? { ...f, prefix } : f))), version: sql`${databasesTable.version} + 1` })
    .where(eq(databasesTable.page_id, pageId));
}

// Databases with a prefixed ID property in a workspace (plain numbers
// without a prefix cannot be referenced).
export async function prefixes(workspaceId: string) {
  return (
    await orm
      .select({ id: pagesTable.id, title: pagesTable.title, fields: databasesTable.fields })
      .from(pagesTable)
      .innerJoin(databasesTable, eq(databasesTable.page_id, pagesTable.id))
      .where(and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at), like(databasesTable.fields, '%"type":"id"%')))
  ).flatMap((p) => {
    const fields: Field[] = JSON.parse(p.fields);
    const field = fields.find((f) => f.type === "id" && f.prefix);
    return field ? [{ pageId: p.id, title: p.title, prefix: field.prefix!, field }] : [];
  });
}
