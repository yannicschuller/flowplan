// A database view on the server: the database a person may read, the view
// and its search with the display names (modules/api/row-window.ts), and the
// ids of the records it shows (the server-side PDF of a view).
import { HttpError } from "@/modules/platform/http-error";
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { database } from "@/modules/databases/database-row";
import { requirePage, pageRole } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { queryDatabaseRows } from "@/modules/databases/database-query";
import { workspaceMembers } from "@/modules/workspaces/bootstrap-pages";
import type { Identity } from "@/modules/shared/types";

// `searchIn`: the search only in this property (#1171).
export type ViewRequest = { view?: string; query?: string; searchIn?: string };

export async function readableDatabase(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  if (await isEncryptedPage(page)) throw new HttpError(400, "Verschlüsselte Datenbanken laden ihre Einträge im Browser.");
  const role = await pageRole(user, page);
  if (!role) throw new HttpError(404, "Seite nicht gefunden.");
  const stored = await database(page.id);
  return { page, role, stored, fields: await visibleFields(user, page, stored.fields) };
}
// A window and its CSV export search the same view using the same display names.
export async function viewQuery(user: Identity, { page, stored, role }: Awaited<ReturnType<typeof readableDatabase>>, request: ViewRequest) {
  const view = stored.views.find((v) => v.id === request.view);
  if (!view) throw new HttpError(404, "Ansicht nicht gefunden.");
  const query = (request.query || "").slice(0, 200);
  const wg = workspaceGuestsTable;
  const guest = (await orm.select({ user_id: wg.user_id }).from(wg).where(and(eq(wg.workspace_id, page.workspace_id), eq(wg.user_id, user.id))).limit(1)).length > 0;
  const { members } = await workspaceMembers(user, page.workspace_id, guest);
  const sprints = stored.settings?.sprints;
  const labels = { members, sprints: Array.isArray(sprints) ? sprints : undefined };
  return { view, options: { query, searchIn: request.searchIn, role, labels } };
}
// The ids of the records a view shows, in its order, filtered and searched
// on the server (the server-side PDF of a view, #1205, modules/import-export/export-content.ts).
export async function viewRowIds(user: Identity, pageId: string, viewId: string, query = "", searchIn?: string): Promise<string[]> {
  const access = await readableDatabase(user, pageId);
  const { view, options } = await viewQuery(user, access, { view: viewId, query, searchIn });
  const found = await queryDatabaseRows(user, access.page, access.fields, view, { ...options, stored: true });
  return found.rows.map((r) => r.id);
}
