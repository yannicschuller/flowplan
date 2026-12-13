// The protected pages of a workspace and the pages below them (#950): which
// pages are marked, every page of their trees, and the marked ones whose
// space this session has not unlocked. The password, the unlocking and the
// marking stay with ./protected-pages.ts, which re-exports these for its
// other callers; ./page-locks.ts imports them from here so that asking for
// the locked pages does not load the protection machinery.
import { and, eq, inArray, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import type { Identity } from "@/modules/shared/types";
import { protectedPages } from "./page-locks-indexes";
import { spaceUnlocked } from "./page-lock-check";

// Whether any page of the instance is protected: without one nothing is
// looked up.
export async function anyProtected() {
  return (await orm.select({ one: sql`1` }).from(pagesTable).where(protectedPages()).limit(1)).length > 0;
}

// The protected pages of a workspace (the marked ones) with their space.
export async function protectedRoots(workspaceId: string) {
  // The old row type: a protected page always has a space (setPageProtected).
  return await orm
    .select({ id: pagesTable.id, space_id: pagesTable.space_id })
    .from(pagesTable)
    .where(and(eq(pagesTable.workspace_id, workspaceId), protectedPages()));
}
// The pages and every page below them.
export async function withDescendants(roots: string[]) {
  const ids = new Set(roots);
  let level = roots;
  for (let depth = 0; level.length && depth < 64; depth++) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 500) {
      const part = level.slice(i, i + 500);
      for (const r of await orm.select({ id: pagesTable.id }).from(pagesTable).where(inArray(pagesTable.parent_id, part)))
        if (!ids.has(r.id)) next.push(r.id);
    }
    for (const page of next) ids.add(page);
    level = next;
  }
  return ids;
}
// Every page of the workspace that is protected or lies below a protected
// page – whether or not the person unlocked it (search: titles only).
export async function protectedTreeIds(workspaceId: string) {
  const roots = (await protectedRoots(workspaceId)).map((r) => r.id);
  return await withDescendants(roots);
}
// The marked pages of the workspace whose space this person has not
// unlocked in this session.
export async function lockedProtectedRoots(user: Identity, workspaceId: string) {
  const roots = await protectedRoots(workspaceId);
  if (!roots.length) return [];
  const open = new Map<string, boolean>();
  const out: string[] = [];
  for (const root of roots) {
    if (root.space_id === null) {
      out.push(root.id);
      continue;
    }
    if (!open.has(root.space_id)) open.set(root.space_id, await spaceUnlocked(user, root.space_id));
    if (!open.get(root.space_id)) out.push(root.id);
  }
  return out;
}
