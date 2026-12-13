// Archived pages (#806): a page with its sub-pages taken out of the sidebar
// tree, the default search, the quick switcher, My tasks, the graph,
// "Verwandte Seiten" and the AI's context – but kept readable and linkable
// (a banner "Archiviert – Wiederherstellen" on the page, links still open
// it). Not the trash: nothing is deleted after a while, shares and
// publications stay. Each space lists its archived pages ("Archiv", the
// content manager's filter, modules/documents/content-manager.ts).
//
// Who may archive and restore: who may move or delete the page – edit
// rights on every page that goes along, no journal PIN left unentered. The
// pages archived together share one archived_at, so restoring the page
// brings exactly those back (sub-pages archived on their own before stay
// archived, as in the trash). A page whose parent is gone meanwhile (in the
// trash, archived, or a record no longer there) comes back at the top of
// its space.
import { z } from "zod";
import { and, eq, inArray, isNotNull, isNull, max, sql } from "drizzle-orm";
import { all, nowText, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { forEachAsync } from "@/modules/shared/each-async";
import type { Identity, Page } from "@/modules/shared/types";

const uuid = z.uuid();

// The pages below `pageId` (with it) that are neither in the trash nor
// archived already.
async function liveSubtree(pageId: string) {
  // Raw: WITH RECURSIVE, and whole page rows (p.*) for requirePage().
  return await all<Page>(
    `WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL AND p.archived_at IS NULL)
     SELECT p.* FROM pages p JOIN tree t ON t.id=p.id WHERE p.deleted_at IS NULL AND p.archived_at IS NULL`,
    pageId,
  );
}

// page.archive: { pageId } – the page and its sub-pages. Inside the command
// transaction. Returns the archived ids.
export async function archivePageTree(user: Identity, input: { pageId?: unknown }, archivedAt = nowText()) {
  const page = await requirePage(user, uuid.parse(input.pageId), true);
  if (page.archived_at) throw new HttpError(409, "Die Seite ist schon archiviert.");
  if (page.template_draft) throw new HttpError(400, "Entwürfe von Vorlagen lassen sich nicht archivieren.");
  const tree = (await liveSubtree(page.id)).filter((p) => !p.synced);
  // Every page that goes along: editable and behind no journal PIN the
  // person has not entered.
  await forEachAsync(tree, async (p) => await requireUnlocked(user, await requirePage(user, p.id, true)));
  for (const p of tree) await orm.update(pagesTable).set({ archived_at: archivedAt, archived_by: user.id }).where(eq(pagesTable.id, p.id));
  return { ok: true, archived: tree.map((p) => p.id), archivedAt };
}

// page.unarchive: { pageId } – the page with the sub-pages archived with it.
export async function restoreArchivedPage(user: Identity, input: { pageId?: unknown }) {
  const page = await requirePage(user, uuid.parse(input.pageId), true);
  await requireUnlocked(user, page);
  if (!page.archived_at) throw new HttpError(409, "Die Seite ist nicht archiviert.");
  const restored = [page];
  let level = [page.id];
  while (level.length) {
    // Raw: whole page rows (SELECT *), returned as the restored pages.
    const children = await all<Page>(
      `SELECT * FROM pages WHERE parent_id IN (${level.map(() => "?").join(",")}) AND deleted_at IS NULL AND archived_at=?`,
      ...level,
      page.archived_at,
    );
    level = children.filter((c) => !restored.some((r) => r.id === c.id)).map((c) => c.id);
    restored.push(...children.filter((c) => level.includes(c.id)));
  }
  await forEachAsync(restored, async (p) => await requireUnlocked(user, await requirePage(user, p.id, true)));
  // Back where it was – unless the parent is gone meanwhile.
  if (await parentGone(page)) {
    const p = pagesTable;
    const [last] = await orm
      .select({ position: max(p.position) })
      .from(p)
      .where(and(eq(p.space_id, page.space_id), isNull(p.parent_id), isNull(p.deleted_at)));
    await orm.update(p).set({ parent_id: null, parent_row_id: null, position: Number(last?.position ?? 0) + 1 }).where(eq(p.id, page.id));
  }
  for (const p of restored) await orm.update(pagesTable).set({ archived_at: null, archived_by: null }).where(eq(pagesTable.id, p.id));
  return { ok: true, restored: restored.map((p) => p.id) };
}

async function parentGone(page: Page) {
  if (!page.parent_id) return false;
  // Raw: the whole page row (SELECT *) as a Page.
  const parent = await one<Page>("SELECT * FROM pages WHERE id=?", page.parent_id);
  if (!parent || parent.deleted_at || parent.archived_at || parent.space_id !== page.space_id) return true;
  return !!page.parent_row_id && !(await orm.select({ one: sql`1` }).from(rowsTable).where(and(eq(rowsTable.id, page.parent_row_id), eq(rowsTable.page_id, page.parent_id))).limit(1)).length;
}

// The archived pages of a workspace (one query): the search, the AI and
// the other lists leave them out (modules/search/search-index.ts, modules/ai/ask.ts,
// modules/documents/related-pages.ts, modules/documents/page-graph.ts).
export async function archivedPageIds(workspaceId: string): Promise<Set<string>> {
  return new Set(
    (await orm.select({ id: pagesTable.id }).from(pagesTable).where(and(eq(pagesTable.workspace_id, workspaceId), isNotNull(pagesTable.archived_at)))).map((r) => r.id),
  );
}
// The same across workspaces, for a list of page ids.
export async function archivedAmong(pageIds: readonly string[]): Promise<Set<string>> {
  if (!pageIds.length) return new Set();
  const ids = [...new Set(pageIds)];
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const slice = ids.slice(i, i + 500);
    for (const r of await orm.select({ id: pagesTable.id }).from(pagesTable).where(and(isNotNull(pagesTable.archived_at), inArray(pagesTable.id, slice))))
      out.add(r.id);
  }
  return out;
}
