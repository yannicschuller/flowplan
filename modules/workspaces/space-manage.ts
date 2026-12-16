// Who may manage a space (modules/workspaces/workspace-lifecycle.ts):
// workspace owners, and editors who own the space – or, for a sub-space
// (#818), a space it sits in. Out of the lifecycle file so that asking
// (chat, AI, encrypted spaces, protection) does not load the lifecycle's
// purge machinery; workspace-lifecycle.ts re-exports canManageSpace for
// its other callers, subspaces.ts the space ancestors it needs.
import { one } from "@/modules/platform/db";
import { memberRole } from "./permissions";
import { SUBSPACE_DEPTH } from "./subspace-tree";
import type { Identity, Space } from "@/modules/shared/types";

// The spaces above `space`, nearest first (at most a few).
export async function storedAncestors(space: Pick<Space, "id" | "parent_id">): Promise<Space[]> {
  const out: Space[] = [];
  const seen = new Set([space.id]);
  for (let parentId = space.parent_id; parentId && !seen.has(parentId) && out.length <= SUBSPACE_DEPTH + 2; ) {
    const parent = await one<Space>("SELECT * FROM spaces WHERE id=?", parentId);
    if (!parent) break;
    seen.add(parent.id);
    out.push(parent);
    parentId = parent.parent_id;
  }
  return out;
}

// Workspace owners, and editors who own the space – or, for a sub-space
// (#818), a space it sits in.
export async function canManageSpace(user: Pick<Identity, "id">, space: Space) {
  const role = await memberRole(user, space.workspace_id);
  if (role === "owner") return true;
  if (role !== "editor") return false;
  if (space.owner_id === user.id) return true;
  return space.parent_id ? (await storedAncestors(space)).some((s) => s.owner_id === user.id) : false;
}
