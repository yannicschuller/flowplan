// The person's folded records in a database's feed views (#981,
// modules/database-model/feed-folds.ts), kept in page_view_prefs.feed_folds of the database
// (NULL: none folded). Looking is not changing: anyone who may open the
// database may fold, and it is nobody else's business (no notification, no
// version, no event).
import { z } from "zod";
import { one, run } from "@/modules/platform/db";
import { requirePage } from "@/modules/workspaces/permissions";
import { HttpError } from "@/modules/platform/http-error";
import { FEED_FOLD_LIMITS, feedFoldsOf, feedViewFoldsSchema, withFeedViewFolds, type FeedFolds } from "@/modules/database-model/feed-folds";
import type { Identity } from "@/modules/shared/types";

export async function feedFolds(user: Pick<Identity, "id">, databaseId: string): Promise<FeedFolds> {
  const row = await one<{ feed_folds: string | null }>("SELECT feed_folds FROM page_view_prefs WHERE user_id=? AND page_id=?", user.id, databaseId);
  return feedFoldsOf(row?.feed_folds);
}

export const feedFoldsInput = z.object({
  pageId: z.string().uuid(),
  viewId: z.string().min(1).max(FEED_FOLD_LIMITS.id),
  folds: feedViewFoldsSchema,
});

// The command `database.feedFolds`: { pageId (the database), viewId, folds:
// { all, rows } } – replaces that view's state; { all: false, rows: [] }
// opens every record again.
export async function setFeedFolds(user: Identity, body: Parameters<typeof feedFoldsInput.parse>[0]): Promise<{ viewId: string; folds: FeedFolds[string] | null }> {
  const b = feedFoldsInput.parse(body);
  const page = await requirePage(user, b.pageId);
  if (!(await one("SELECT 1 AS ok FROM databases WHERE page_id=?", page.id))) throw new HttpError(400, "Keine Datenbank.");
  const next = withFeedViewFolds(await feedFolds(user, page.id), b.viewId, b.folds);
  const value = Object.keys(next).length ? JSON.stringify(next) : null;
  await run(
    `INSERT INTO page_view_prefs(user_id,page_id,feed_folds,updated_at) VALUES(?,?,?,?)
     ON CONFLICT(user_id,page_id) DO UPDATE SET feed_folds=excluded.feed_folds,updated_at=excluded.updated_at`,
    user.id,
    page.id,
    value,
    Date.now(),
  );
  // Nothing chosen any more: no row.
  if (value === null)
    await run(
      `DELETE FROM page_view_prefs WHERE user_id=? AND page_id=? AND properties_collapsed IS NULL AND completed_mine IS NULL
       AND record_properties_phone IS NULL AND record_properties_desktop IS NULL AND related_collapsed IS NULL AND feed_folds IS NULL`,
      user.id,
      page.id,
    );
  return { viewId: b.viewId, folds: next[b.viewId] ?? null };
}
