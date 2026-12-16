// The pages of a space as a library that the asking person may read
// (modules/documents/library-server.ts shows the shelves and searches
// them): no titles of journals behind a PIN not entered or of encrypted
// spaces, no workflows for guests. Cut out of library-server.ts so the
// mobile widgets (modules/mobile/mobile-widget-kinds.ts) that list a
// library's pages need not load the library search.
import { all, sql } from "@/modules/platform/db";
import { filterAsync } from "@/modules/shared/each-async";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { isGuest, pageRole, requireMember, spaceRole, workspaceRoles } from "@/modules/workspaces/permissions";
import { SPACE_ORDER } from "@/modules/workspaces/space-order";
import type { Identity, Page, Space } from "@/modules/shared/types";
import { spacesAsShown } from "@/modules/workspaces/workspace-navigation";
import { workspaceNavigation } from "@/modules/workspaces/workspace-navigation-server";

// The pages the person may read among `pages` (stored rows of one
// workspace): no titles of journals behind a PIN not entered or of
// encrypted spaces, no workflows for guests.
async function readable(user: Identity, workspaceId: string, pages: Page[]) {
  await workspaceRoles(user, workspaceId);
  const guest = await isGuest(user, workspaceId);
  const locked = await lockedPageIds(user, workspaceId);
  return await filterAsync(pages, async (p) => !locked.has(p.id) && !(guest && p.kind === "workflow") && !!(await pageRole(user, p)));
}

export async function spaceLibraryPages(user: Identity, space: Space) {
  const pages = await all<Page>("SELECT * FROM pages WHERE space_id=? AND deleted_at IS NULL AND synced=0 ORDER BY position", space.id);
  return await readable(user, space.workspace_id, pages);
}

// The spaces shown as a library that the person sees (they may open the
// space or a page of it is shared with them) and their readable pages: two
// queries for all shelves, whatever their size. With the workspace as a
// library (#564, modules/workspaces/workspace-navigation.ts) every space is a shelf.
export async function libraryPages(user: Identity, workspaceId: string) {
  await requireMember(user, workspaceId);
  const nav = await workspaceNavigation(workspaceId);
  const spaces = spacesAsShown(
    await all<Space>(`SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL${nav.library ? "" : " AND library=1"} ORDER BY ${SPACE_ORDER}`, workspaceId),
    nav,
  );
  if (!spaces.length) return { spaces, pages: [] };
  const pages = await readable(
    user,
    workspaceId,
    await all<Page>(
      `SELECT * FROM pages WHERE space_id IN ${sql.jsonValues()} AND deleted_at IS NULL AND synced=0 ORDER BY position`,
      JSON.stringify(spaces.map((s) => s.id)),
    ),
  );
  const withPages = new Set(pages.map((p) => p.space_id));
  const shown = await filterAsync(spaces, async (s) => withPages.has(s.id) || !!(await spaceRole(user, s)));
  const ids = new Set(shown.map((s) => s.id));
  return { spaces: shown, pages: pages.filter((p) => ids.has(p.space_id)) };
}
