// Taking content out of a private space (0.17.1): moving a page, a record or
// a sub-space where other people read it is up to whoever manages the space
// and may see it. Who only writes there, or in a single page shared from it,
// changes the content but does not decide who else gets it.
import { HttpError } from "./auth";
import { one } from "./db";
import { isGuest, pageRole, spaceRole } from "./permissions";
import { storedAncestors } from "./subspaces";
import type { Identity, Page, Space } from "./types";
import { canManageSpace } from "./workspace-lifecycle";

const spaceOf = async (spaceId: string) => await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
const writes = (role: string | null) => role === "editor" || role === "owner";

// The private space whose access decides here: the space itself, or for a
// sub-space with inherited access the one above it. Null: the team's.
export async function privateSpaceOf(space: Space): Promise<Space | null> {
  for (const s of [space, ...(await storedAncestors(space))]) if (s.visibility === "private") return s;
  return null;
}

// Whether content of `from` may go to `to` (spaces; null: the top level).
export async function mayTakeOut(user: Identity, from: Space | string, to: Space | string | null) {
  const source = typeof from === "string" ? await spaceOf(from) : from;
  const target = typeof to === "string" ? await spaceOf(to) : to;
  if (!source || source.id === target?.id) return true;
  const inside = await privateSpaceOf(source);
  const goal = target && (await privateSpaceOf(target));
  if (inside?.id === goal?.id) return true;
  // A guest's own private spaces stay theirs (command member.guest), but
  // what others shared with them does not go in there.
  if (goal && goal.owner_id === user.id && (await isGuest(user, goal.workspace_id))) return false;
  return !inside || ((await canManageSpace(user, inside)) && !!(await spaceRole(user, inside)));
}
export async function requireTakeOut(user: Identity, from: Space | string, to: Space | string | null) {
  if (!(await mayTakeOut(user, from, to)))
    throw new HttpError(403, "Aus einem privaten Bereich herausnehmen darf nur, wer ihn verwaltet.");
}

// A copy next to a page of a private space ("page.duplicate"): by who writes
// in that place, not by somebody the single page is shared with.
export async function requireCopyBeside(user: Identity, page: Page) {
  const space = await spaceOf(page.space_id as string);
  if (!space || !(await privateSpaceOf(space))) return;
  const parent = page.parent_id ? await one<Page>("SELECT * FROM pages WHERE id=?", page.parent_id) : null;
  if (!writes(parent ? await pageRole(user, parent) : await spaceRole(user, space)))
    throw new HttpError(403, "Hier darfst du keine Kopie erstellen: Die Seite liegt in einem privaten Bereich, und nur sie ist mit dir geteilt.");
}
