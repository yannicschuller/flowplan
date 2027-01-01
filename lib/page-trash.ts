// Moving a page with its sub-pages to the trash (page.delete, and the
// sub-pages of a record that goes to the trash, lib/record-pages.ts).
// Inside the command transaction.
import { all, nowText, run } from "./db";
import { pageRole, requirePage } from "./permissions";
import { journalLocked, requireUnlocked } from "./journal-extras";
import { revokeRecordSharesOfPage } from "./record-share";
import { dropLiveProjectionsOfRoot } from "./shared-live";
import { filterAsync, forEachAsync } from "./each-async";
import type { Identity, Page } from "./types";

// The pages moved to the trash, all with the same date (`deletedAt`), so
// restoring brings them back together. Sub-pages already in the trash stay
// there with their own date (lib/trash.ts).
export async function trashPageTree(user: Identity, pageId: string, deletedAt = nowText()) {
  const tree = await all<{ id: string; deleted_at: string | null }>(
    "WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id) SELECT p.id,p.deleted_at FROM pages p JOIN tree t ON t.id=p.id",
    pageId,
  );
  const subtree = tree.filter((p) => !p.deleted_at).map((p) => p.id);
  // Every page that goes along: editable, and behind no journal PIN the
  // person has not entered (a journal further down).
  await forEachAsync(subtree, async (child) => await requireUnlocked(user, await requirePage(user, child, true, true)));
  for (const child of subtree) {
    await run("DELETE FROM publication_pages WHERE page_id=? OR root_id=?", child, child);
    await run("DELETE FROM publications WHERE page_id=?", child);
    await dropLiveProjectionsOfRoot(child);
    await run("DELETE FROM share_links WHERE root_id=?", child);
    await run("DELETE FROM share_link_pages WHERE page_id=?", child);
    await revokeRecordSharesOfPage(child);
    await run("DELETE FROM collect_links WHERE page_id=?", child);
    // A public form stays off after restoring, like every other way in from
    // outside; its address stays, switched on again it is the same one.
    await run("UPDATE forms SET enabled=0 WHERE page_id=? AND enabled=1 AND internal=0", child);
    await run("UPDATE pages SET deleted_at=?,public_token=NULL WHERE id=?", deletedAt, child);
  }
  // Workflow pages in the trash behave as paused (#168).
  const { trashWorkflows } = await import("./workflows/store");
  await trashWorkflows(subtree, user.id);
  return subtree;
}

// Before the question "Its public link ends for good" ("page.trashCheck"):
// the pages of these trees with a way in from outside that trashPageTree
// ends and restoring does not bring back – published, a link to the page or
// to one of its records, a link to collect files. Only what opens now: no
// expired or paused link, none that a call made for its guests. A page that
// only goes along in the publication or link of a page above has none.
// Told are only pages the person may edit and has unlocked; with another one
// in the tree the trash refuses anyway. `forms`: those with an open public
// form, which the trash switches off.
export async function publicPagesOf(user: Identity, pageIds: string[]): Promise<{ linked: string[]; forms: string[] }> {
  await forEachAsync(pageIds, async (pageId) => await requirePage(user, pageId, true));
  const now = Date.now();
  const open = (table: string, where: string) => `EXISTS(SELECT 1 FROM ${table} l WHERE ${where} AND (l.expires_at IS NULL OR l.expires_at>?))`;
  const inTree = async (where: string, ...params: number[]) => {
    const pages = await all<Page>(
      `WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id IN (${pageIds.map(() => "?").join(",")}) UNION SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id)
      SELECT p.* FROM pages p JOIN tree t ON t.id=p.id WHERE p.deleted_at IS NULL AND (${where})`,
      ...pageIds,
      ...params,
    );
    return (await filterAsync(pages, async (p) => ["editor", "owner"].includes((await pageRole(user, p)) || "") && !(await journalLocked(user, p)))).map((p) => p.id);
  };
  const linked = await inTree(
    `(p.public_token IS NOT NULL AND NOT EXISTS(SELECT 1 FROM publications u WHERE u.page_id=p.id AND u.expires_at<=?))
      OR ${open("share_links", "l.root_id=p.id AND l.call_id IS NULL")}
      OR ${open("record_shares", "l.page_id=p.id")}
      OR ${open("collect_links", "l.page_id=p.id AND l.enabled=1")}`,
    now, now, now, now,
  );
  return { linked, forms: await inTree("EXISTS(SELECT 1 FROM forms f WHERE f.page_id=p.id AND f.enabled=1 AND f.internal=0)") };
}
