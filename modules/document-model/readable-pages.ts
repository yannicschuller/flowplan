// The pages a person may read across their workspaces, for option lists and
// the capture targets (captureTargetList). Cut verbatim out of
// modules/mobile/mobile-widgets.ts, which re-exports it, so the AI's capture
// suggestion reads the targets without loading the widgets.
import { eq } from "drizzle-orm";
import { all } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { pageRole } from "@/modules/workspaces/permissions";
import { filterAsync } from "@/modules/shared/each-async";
import type { Identity, Page } from "@/modules/shared/types";
import { clip, untitled } from "./widget-page-access";

export const workspaceIds = async (user: Identity) =>
  (await orm.select({ workspace_id: membersTable.workspace_id }).from(membersTable).where(eq(membersTable.user_id, user.id))).map((m) => m.workspace_id);

// Readable pages across the person's workspaces, or in one (for option lists).
type Listed = Page & { space_name: string; workspace_name: string; encrypted: number };
export async function readablePages(user: Identity, kinds: Page["kind"][], limit = 300, workspaceId?: string) {
  const out: (Listed & { pinLocked: boolean })[] = [];
  for (const wid of await workspaceIds(user)) {
    if (workspaceId && wid !== workspaceId) continue;
    const locked = await lockedPageIds(user, wid);
    // Raw: the whole page row (p.*) is read as a Page for pageRole().
    const pages = await all<Listed>(
      `SELECT p.*,s.name space_name,w.name workspace_name,COALESCE(s.encrypted,0) encrypted FROM pages p
         JOIN spaces s ON s.id=p.space_id JOIN workspaces w ON w.id=p.workspace_id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND COALESCE(p.synced,0)=0
         AND p.kind IN (${kinds.map(() => "?").join(",")})
       ORDER BY lower(p.title) LIMIT 2000`,
      wid,
      ...kinds,
    );
    for (const page of pages) {
      if (out.length >= limit) return out;
      if (!(await pageRole(user, page))) continue;
      out.push({ ...page, pinLocked: locked.has(page.id) && !page.encrypted });
    }
  }
  return out;
}
export const listedPage = (p: Listed & { pinLocked: boolean }) => ({
  id: p.id,
  // Nothing of encrypted spaces; titles stay where the sidebar shows them.
  name: p.encrypted ? "" : clip(p.title || untitled()),
  icon: p.encrypted ? "" : p.icon,
  kind: p.kind,
  space: clip(p.space_name, 40),
  workspace: clip(p.workspace_name, 40),
  ...(!!p.encrypted && { encrypted: true }),
  ...(p.pinLocked && { locked: true }),
});

export const rank = { "": 0, viewer: 1, editor: 2, owner: 3 };
// Where the person may capture to: databases (a record) and documents (a
// sub page, or a task appended to the page).
export async function captureTargetList(user: Identity) {
  return (await filterAsync(await readablePages(user, ["database", "document"], 400), async (p) => !p.encrypted && !p.pinLocked && !p.locked && !p.journal_date && rank[await pageRole(user, p) || ""] >= 2))
    .slice(0, 200)
    .map(listedPage);
}
