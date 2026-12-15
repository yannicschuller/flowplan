// What a person folded or unfolded in the sidebar (#97), stored in their
// account per workspace (schema 86, table sidebar_state) and so the same on
// all their devices. The bootstrap sends it along; the client saves changes
// (debounced) with the command `sidebar.state` and keeps a copy on the
// device so the first render does not flicker.
//
// The state is a short list of keys, each one a choice that differs from
// the default (modules/ui/sidebar-folds.ts).
// Keys of pages and spaces that are gone (deleted, in the trash) or pages
// without sub-pages are dropped whenever the state is read or saved, and the
// list keeps at most SIDEBAR_STATE_LIMIT keys (the oldest go first).
// Folding is nobody else's business: no event, no version, no activity.
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { sidebarStateTable } from "@/modules/platform/db-schema/sidebar-state";
import { requireMember } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";
import { applySidebarChanges, isSidebarKey, pruneSidebarKeys, SIDEBAR_CHANGES_LIMIT } from "@/modules/ui/sidebar-folds";

async function knownIn(workspaceId: string) {
  const pages = await orm
    .select({ id: pagesTable.id, parent_id: pagesTable.parent_id })
    .from(pagesTable)
    .where(and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at)));
  return {
    pages: new Set(pages.map((p) => p.id)),
    parents: new Set(pages.flatMap((p) => (p.parent_id ? [p.parent_id] : []))),
    spaces: new Set(
      (await orm.select({ id: spacesTable.id }).from(spacesTable).where(and(eq(spacesTable.workspace_id, workspaceId), isNull(spacesTable.deleted_at)))).map((s) => s.id),
    ),
  };
}

async function stored(userId: string, workspaceId: string) {
  const [row] = await orm
    .select({ keys: sidebarStateTable.keys, updated_at: sidebarStateTable.updated_at })
    .from(sidebarStateTable)
    .where(and(eq(sidebarStateTable.user_id, userId), eq(sidebarStateTable.workspace_id, workspaceId)))
    .limit(1);
  if (!row) return null;
  let keys: unknown;
  try {
    keys = JSON.parse(row.keys);
  } catch {
    return { keys: [], updatedAt: row.updated_at };
  }
  return { keys: Array.isArray(keys) ? keys.filter(isSidebarKey) : [], updatedAt: row.updated_at };
}

// For the bootstrap: null when the person never folded anything here (the
// client then takes over what this device remembered before #97).
export async function sidebarState(
  user: Pick<Identity, "id">,
  workspaceId: string,
): Promise<{ keys: string[]; updatedAt: number } | null> {
  const state = await stored(user.id, workspaceId);
  if (!state) return null;
  return { keys: pruneSidebarKeys(state.keys, await knownIn(workspaceId)), updatedAt: state.updatedAt };
}

export const sidebarStateInput = z.object({
  workspaceId: z.string().uuid(),
  changes: z
    .record(z.string().max(80), z.boolean())
    .refine((changes) => Object.keys(changes).length <= SIDEBAR_CHANGES_LIMIT, "Zu viele Änderungen."),
});

// The command `sidebar.state`: { workspaceId, changes: { key: boolean } }.
export async function saveSidebarState(user: Identity, b: z.output<typeof sidebarStateInput>): Promise<{ keys: string[]; updatedAt: number }> {
  await requireMember(user, b.workspaceId);
  const keys = pruneSidebarKeys(
    applySidebarChanges((await stored(user.id, b.workspaceId))?.keys || [], b.changes),
    await knownIn(b.workspaceId),
  );
  const updatedAt = Date.now();
  await orm
    .insert(sidebarStateTable)
    .values({ user_id: user.id, workspace_id: b.workspaceId, keys: JSON.stringify(keys), updated_at: updatedAt })
    .onConflictDoUpdate({
      target: [sidebarStateTable.user_id, sidebarStateTable.workspace_id],
      set: { keys: sql`excluded.keys`, updated_at: sql`excluded.updated_at` },
    });
  return { keys, updatedAt };
}
