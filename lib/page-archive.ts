// Archived pages (#806): a page with its sub-pages taken out of the sidebar
// tree, the default search, the quick switcher, My tasks, the graph,
// "Verwandte Seiten" and the AI's context – but kept readable and linkable
// (a banner "Archiviert – Wiederherstellen" on the page, links still open
// it). Not the trash: nothing is deleted after a while, shares and
// publications stay. Each space lists its archived pages ("Archiv", the
// content manager's filter, lib/content-manager.ts).
//
// Who may archive and restore: who may move or delete the page – edit
// rights on every page that goes along, no journal PIN left unentered. The
// pages archived together share one archived_at, so restoring the page
// brings exactly those back (sub-pages archived on their own before stay
// archived, as in the trash). A page whose parent is gone meanwhile (in the
// trash, archived, or a record no longer there) comes back at the top of
// its space.
import { z } from "zod";
import { all, nowText, one, run } from "./db";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import { requireUnlocked } from "./journal-extras";
import { forEachAsync } from "./each-async";
import type { Identity, Page } from "./types";

const uuid = z.uuid();

// The pages below `pageId` (with it) that are neither in the trash nor
// archived already.
async function liveSubtree(pageId: string) {
  return await all<Page>(
    `WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL AND p.archived_at IS NULL)
     SELECT p.* FROM pages p JOIN tree t ON t.id=p.id WHERE p.deleted_at IS NULL AND p.archived_at IS NULL`,
    pageId,
  );
}

// page.archive: { pageId } – the page and its sub-pages. Inside the command
// transaction. Returns the archived ids.
export async function archivePageTree(user: Identity, input: Record<string, unknown>, archivedAt = nowText()) {
  const page = await requirePage(user, uuid.parse(input.pageId), true);
  if (page.archived_at) throw new HttpError(409, "Die Seite ist schon archiviert.");
  // Sub-pages that are read-only go along, as when moving or deleting (#1934).
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  if (page.template_draft) throw new HttpError(400, "Entwürfe von Vorlagen lassen sich nicht archivieren.");
  const tree = (await liveSubtree(page.id)).filter((p) => !p.synced);
  // Every page that goes along: editable and behind no journal PIN the
  // person has not entered.
  await forEachAsync(tree, async (p) => await requireUnlocked(user, await requirePage(user, p.id, true)));
  for (const p of tree) await run("UPDATE pages SET archived_at=?,archived_by=? WHERE id=?", archivedAt, user.id, p.id);
  return { ok: true, archived: tree.map((p) => p.id), archivedAt };
}

// page.unarchive: { pageId } – the page with the sub-pages archived with it.
export async function restoreArchivedPage(user: Identity, input: Record<string, unknown>) {
  const page = await requirePage(user, uuid.parse(input.pageId), true);
  await requireUnlocked(user, page);
  if (!page.archived_at) throw new HttpError(409, "Die Seite ist nicht archiviert.");
  const restored = [page];
  let level = [page.id];
  while (level.length) {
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
    const last = await one<{ position: number | null }>(
      "SELECT MAX(position) position FROM pages WHERE space_id=? AND parent_id IS NULL AND deleted_at IS NULL",
      page.space_id,
    );
    await run("UPDATE pages SET parent_id=NULL,parent_row_id=NULL,position=? WHERE id=?", Number(last?.position ?? 0) + 1, page.id);
  }
  for (const p of restored) await run("UPDATE pages SET archived_at=NULL,archived_by=NULL WHERE id=?", p.id);
  return { ok: true, restored: restored.map((p) => p.id) };
}

async function parentGone(page: Page) {
  if (!page.parent_id) return false;
  const parent = await one<Page>("SELECT * FROM pages WHERE id=?", page.parent_id);
  if (!parent || parent.deleted_at || parent.archived_at || parent.space_id !== page.space_id) return true;
  return !!page.parent_row_id && !(await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", page.parent_row_id, page.parent_id));
}

// The archived pages of a workspace (one query): the search, the AI and
// the other lists leave them out (lib/search-index.ts, lib/ai/ask.ts,
// lib/related-pages.ts, lib/page-graph.ts).
export async function archivedPageIds(workspaceId: string): Promise<Set<string>> {
  return new Set(
    (await all<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND archived_at IS NOT NULL", workspaceId)).map((r) => r.id),
  );
}
// The same across workspaces, for a list of page ids.
export async function archivedAmong(pageIds: readonly string[]): Promise<Set<string>> {
  if (!pageIds.length) return new Set();
  const ids = [...new Set(pageIds)];
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const slice = ids.slice(i, i + 500);
    for (const r of await all<{ id: string }>(
      `SELECT id FROM pages WHERE archived_at IS NOT NULL AND id IN (${slice.map(() => "?").join(",")})`,
      ...slice,
    ))
      out.add(r.id);
  }
  return out;
}
