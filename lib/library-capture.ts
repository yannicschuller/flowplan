// Capturing into a library (#2071): a book and a chapter of a space shown as
// a library open as their overview (lib/library.ts opensAsOverview), so text
// appended to one of them would only show as its description. A capture
// there becomes a page of its own: into the chosen chapter, or into the
// chapter "Eingang" of the chosen book, made with the first capture. Pages
// further down are written to as everywhere.
//
// Quick capture of the desktop app (lib/desktop-capture.ts), the phones'
// widgets, share sheets and the watch (lib/mobile-widget-actions.ts
// subPage()) all ask here.
import { command } from "./api";
import { all, one } from "./db";
import { ct } from "./content-locale";
import { opensAsOverview } from "./library";
import { requirePage, spaceRole } from "./permissions";
import type { Identity, Page, Space } from "./types";
import { workspaceNavigation } from "./workspace-navigation-server";

type Placed = Pick<Page, "id" | "kind" | "space_id" | "workspace_id" | "parent_id" | "journal_date">;

// 0 for a book, 1 for a chapter; null for every other page.
async function overviewLevel(page: Placed): Promise<0 | 1 | null> {
  if (page.journal_date || !opensAsOverview(page, 0)) return null;
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", page.space_id);
  if (!space || (!space.library && !(await workspaceNavigation(page.workspace_id)).library)) return null;
  // The own page "Aufgaben" of My tasks (lib/personal-tasks.ts) is a list, not a book.
  if (await one("SELECT 1 FROM personal_task_pages WHERE page_id=?", page.id)) return null;
  if (!page.parent_id) return 0;
  const parent = await one<{ parent_id: string | null }>("SELECT parent_id FROM pages WHERE id=?", page.parent_id);
  return parent && !parent.parent_id ? 1 : null;
}

// Whether a capture into the page becomes a page of its own. Not for
// somebody who may write the page but make none in its space: theirs is
// added to the text, as before.
export async function capturesAsPage(user: Identity, page: Placed) {
  if ((await overviewLevel(page)) === null) return false;
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", page.space_id);
  return !!space && ["editor", "owner"].includes((await spaceRole(user, space)) || "");
}

// The page the captured one goes below: a book's chapter "Eingang" (made
// when it is missing, inside the caller's transaction), else the target.
export async function captureParent(writer: Identity, target: Page): Promise<Page> {
  if ((await overviewLevel(target)) !== 0 || !(await capturesAsPage(writer, target))) return target;
  // Of whichever language the chapter was made in.
  const names = new Set([ct("Eingang", "Inbox"), "Eingang", "Inbox"].map((name) => name.toLowerCase()));
  const chapters = await all<Page>("SELECT * FROM pages WHERE parent_id=? AND kind='document' AND deleted_at IS NULL AND COALESCE(locked,0)=0 ORDER BY position", target.id);
  for (const chapter of chapters) {
    if (!names.has(chapter.title.trim().toLowerCase())) continue;
    try {
      return await requirePage(writer, chapter.id, true);
    } catch {
      // Not theirs to write: one of their own.
    }
  }
  const { id } = (await command(
    writer,
    { action: "page.create", workspaceId: target.workspace_id, spaceId: target.space_id, parentId: target.id, title: ct("Eingang", "Inbox"), kind: "document" },
    true,
  )) as { id: string };
  return await requirePage(writer, id, true);
}

// The title of the book a chapter is in, for the list of targets: chapters
// of different books often have the same name.
export async function chapterBook(page: Placed, titleOf: (id: string) => string | undefined) {
  return page.parent_id && (await overviewLevel(page)) === 1 ? titleOf(page.parent_id) : undefined;
}
