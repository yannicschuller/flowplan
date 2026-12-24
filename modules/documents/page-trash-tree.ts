// Moving a page with its sub-pages to the trash (page.delete, and the
// sub-pages of a record that goes to the trash, modules/databases/record-pages.ts).
// Inside the command transaction. Cut verbatim out of ./page-trash.ts,
// which re-exports it, so that trashing a record's sub-pages need not
// load the workflow store: the workflow pause itself is the workflows' own
// (modules/workflows/run-control.ts pauseWorkflow), called through the
// platform slot (modules/platform/workflow-page-hooks.ts), and the record check
// is the store's own (modules/document-model/workflow-exists.ts hasWorkflowRecord).
import { eq, or } from "drizzle-orm";
import { all, nowText, run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { publicationPagesTable } from "@/modules/platform/db-schema/publication-pages";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { shareLinkPagesTable } from "@/modules/platform/db-schema/share-link-pages";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { hasWorkflowRecord } from "@/modules/document-model/workflow-exists";
import { pauseWorkflow } from "@/modules/platform/workflow-page-hooks";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { revokeRecordSharesOfPage } from "@/modules/workspaces/record-share-revoke";
import { dropLiveProjectionsOfRoot } from "@/modules/document-model/shared-live";
import { forEachAsync } from "@/modules/shared/each-async";
import type { Identity } from "@/modules/shared/types";

// The pages moved to the trash, all with the same date (`deletedAt`), so
// restoring brings them back together. Sub-pages already in the trash stay
// there with their own date (modules/documents/trash.ts).
export async function trashPageTree(user: Identity, pageId: string, deletedAt = nowText()) {
  // Raw: WITH RECURSIVE has no builder form.
  const tree = await all<{ id: string; deleted_at: string | null }>(
    "WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id) SELECT p.id,p.deleted_at FROM pages p JOIN tree t ON t.id=p.id",
    pageId,
  );
  const subtree = tree.filter((p) => !p.deleted_at).map((p) => p.id);
  // Every page that goes along: editable, and behind no journal PIN the
  // person has not entered (a journal further down).
  await forEachAsync(subtree, async (child) => await requireUnlocked(user, await requirePage(user, child, true, true)));
  for (const child of subtree) {
    await orm.delete(publicationPagesTable).where(or(eq(publicationPagesTable.page_id, child), eq(publicationPagesTable.root_id, child)));
    await orm.delete(publicationsTable).where(eq(publicationsTable.page_id, child));
    await dropLiveProjectionsOfRoot(child);
    await orm.delete(shareLinksTable).where(eq(shareLinksTable.root_id, child));
    await orm.delete(shareLinkPagesTable).where(eq(shareLinkPagesTable.page_id, child));
    await revokeRecordSharesOfPage(child);
    await run("DELETE FROM collect_links WHERE page_id=?", child);
    await orm.update(pagesTable).set({ deleted_at: deletedAt, public_token: null }).where(eq(pagesTable.id, child));
  }
  // Workflow pages in the trash behave as paused (#168).
  for (const pid of subtree)
    if (await hasWorkflowRecord(pid)) await pauseWorkflow(pid, { status: "paused", reason: "Im Papierkorb.", by: user.id });
  return subtree;
}
