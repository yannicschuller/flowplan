// Deleting pages for good: a page's public ways in end (publications,
// share links, record shares, forms, presence), its files go unless
// another page still shows them, and what hangs on the page by name
// alone (search and AI entries, reminders, rules, logs) is cleaned up.
// Cut verbatim out of ./workspace-lifecycle.ts, which re-exports
// purgePages, so that purging a record's sub-pages
// (modules/databases/record-pages.ts) need not load the lifecycle.
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { nowText, run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiAccessRulesTable } from "@/modules/platform/db-schema/ai-access-rules";
import { aiBlocksTable } from "@/modules/platform/db-schema/ai-blocks";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { formSubmissionsTable } from "@/modules/platform/db-schema/form-submissions";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { inboundMessagesTable } from "@/modules/platform/db-schema/inbound-messages";
import { inviteGrantsTable } from "@/modules/platform/db-schema/invite-grants";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pendingFileDeletionsTable } from "@/modules/platform/db-schema/pending-file-deletions";
import { presenceTable } from "@/modules/platform/db-schema/presence";
import { publicationPagesTable } from "@/modules/platform/db-schema/publication-pages";
import { publicationParkedTable } from "@/modules/platform/db-schema/publication-parked";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { searchDirtyTable } from "@/modules/platform/db-schema/search-dirty";
import { shareLinkPagesTable } from "@/modules/platform/db-schema/share-link-pages";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { timeRatesTable } from "@/modules/platform/db-schema/time-rates";
import { twoWayRelationsTable } from "@/modules/platform/db-schema/two-way-relations";
import { removeCellSearch, removePages } from "@/modules/platform/search-store";
import { dropLiveProjectionsOfRoot } from "./live-projections";
import { forgetPagePresence } from "./page-presence";
import { revokeRecordSharesOfPage } from "./record-share-revoke";
import { fileHeirs } from "./file-usage";
import type { Field, Page } from "@/modules/shared/types";

export async function revokePage(pageId: string) {
  await orm.delete(publicationPagesTable).where(or(eq(publicationPagesTable.root_id, pageId), eq(publicationPagesTable.page_id, pageId)));
  await orm.delete(publicationsTable).where(eq(publicationsTable.page_id, pageId));
  await orm.delete(publicationParkedTable).where(eq(publicationParkedTable.page_id, pageId));
  await dropLiveProjectionsOfRoot(pageId);
  await orm.delete(shareLinksTable).where(eq(shareLinksTable.root_id, pageId));
  await orm.delete(shareLinkPagesTable).where(eq(shareLinkPagesTable.page_id, pageId));
  await revokeRecordSharesOfPage(pageId);
  await run("DELETE FROM collect_links WHERE page_id=?", pageId);
  await orm.update(pagesTable).set({ public_token: null }).where(eq(pagesTable.id, pageId));
  await orm.update(formsTable).set({ enabled: 0 }).where(eq(formsTable.page_id, pageId));
  await orm.delete(notificationsTable).where(eq(notificationsTable.page_id, pageId));
  await orm.delete(presenceTable).where(eq(presenceTable.page_id, pageId));
  forgetPagePresence(pageId);
}
// Only invoked inside the command transaction. File removal is queued until commit.
// `whole`: the workspace goes with them (purgeWorkspace), nothing is left
// that could still use a file.
export async function purgePages(workspaceId: string, pages: Page[], whole = false) {
  const ids = new Set(pages.map((page) => page.id));
  // Files of these pages that other pages still show (#944: an image moved
  // to another page by copying its address, a record or a board using it)
  // stay and belong to one of those pages from now on – its rights and its
  // workspace's storage, as for any file of that page (no longer an entry of
  // a folder, #1658). Only the others are deleted. One scan of the workspace for the whole batch, and none when
  // the pages have no files.
  const files: string[] = [];
  for (const page of pages)
    for (const f of await orm.select({ id: filesTable.id }).from(filesTable).where(eq(filesTable.page_id, page.id))) files.push(f.id);
  const heirs = whole || !files.length ? new Map<string, string>() : await fileHeirs(workspaceId, files, ids);
  for (const [fileId, heir] of heirs) {
    await orm.update(filesTable).set({ page_id: heir, in_folder: 0 }).where(eq(filesTable.id, fileId));
    await orm.insert(searchDirtyTable).values({ page_id: heir, row_id: `f:${fileId}` }).onConflictDoNothing();
  }
  // Sever pairs before deleting their endpoints. Remaining relation fields stay visible,
  // but their references to deleted records are removed as referential cleanup.
  for (const page of pages)
    await orm.delete(twoWayRelationsTable).where(or(eq(twoWayRelationsTable.left_page, page.id), eq(twoWayRelationsTable.right_page, page.id)));
  for (const db of await orm
    .select({ page_id: databasesTable.page_id, fields: databasesTable.fields })
    .from(databasesTable)
    .innerJoin(pagesTable, eq(pagesTable.id, databasesTable.page_id))
    .where(eq(pagesTable.workspace_id, workspaceId))) {
    if (ids.has(db.page_id)) continue;
    const stored: Field[] = JSON.parse(db.fields);
    const fields = stored.filter(
      (field) => field.type === "relation" && ids.has(field.relationPage || ""),
    );
    if (!fields.length) continue;
    for (const row of await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, db.page_id))) {
      const cells = JSON.parse(row.cells);
      let changed = false;
      for (const field of fields)
        if (Array.isArray(cells[field.id]) && cells[field.id].length) {
          cells[field.id] = [];
          changed = true;
        }
      if (changed)
        await orm
          .update(rowsTable)
          .set({ cells: JSON.stringify(cells), version: sql`${rowsTable.version} + 1`, updated_at: nowText() })
          .where(eq(rowsTable.id, row.id));
    }
  }
  for (const page of pages) {
    await revokePage(page.id);
    // What is left of the page's files (the ones still used moved above).
    await orm
      .insert(pendingFileDeletionsTable)
      .select(orm.select({ id: filesTable.id }).from(filesTable).where(eq(filesTable.page_id, page.id)))
      .onConflictDoNothing();
    await orm
      .delete(formSubmissionsTable)
      .where(inArray(formSubmissionsTable.form_token, orm.select({ token: formsTable.token }).from(formsTable).where(eq(formsTable.page_id, page.id))));
    await orm.delete(grantsTable).where(eq(grantsTable.resource_id, page.id));
    await orm.update(pagesTable).set({ parent_id: null }).where(and(eq(pagesTable.parent_id, page.id), eq(pagesTable.workspace_id, workspaceId)));
  }
  // What does not go with the page by itself (no foreign key): search and AI
  // entries, reminders, rules and logs naming the page or its records.
  for (const page of pages) {
    // Raw: table names from a list.
    for (const table of ["automation_runs", "ticket_messages", "calendar_sync_items"])
      await run(`DELETE FROM ${table} WHERE row_id IN (SELECT id FROM rows WHERE page_id=?)`, page.id);
    for (const table of ["task_reminders", "ai_auto_dirty", "ai_embeddings", "offline_changes", "webhooks"])
      await run(`DELETE FROM ${table} WHERE page_id=?`, page.id);
    await orm.delete(aiAccessRulesTable).where(and(eq(aiAccessRulesTable.target_id, page.id), eq(aiAccessRulesTable.kind, "page")));
    await orm.delete(aiBlocksTable).where(and(eq(aiBlocksTable.target_id, page.id), eq(aiBlocksTable.kind, "page")));
    await orm.delete(inviteGrantsTable).where(eq(inviteGrantsTable.resource_id, page.id));
    await orm.delete(timeRatesTable).where(and(eq(timeRatesTable.kind, "project"), eq(timeRatesTable.target_id, page.id)));
    await orm.update(inboundMessagesTable).set({ page_id: null, row_id: null }).where(eq(inboundMessagesTable.page_id, page.id));
  }
  // The full-text index in one pass per batch (a scan, page_id is not indexed).
  await removePages([...ids]);
  await removeCellSearch([...ids]);
  for (const page of pages) await orm.delete(pagesTable).where(eq(pagesTable.id, page.id));
}
