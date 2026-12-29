// Where pages may go ("page.movePlaces"): the "Verschieben" dialogs offer
// only what page.move (lib/api.ts) accepts. Same checks, asked for every
// destination of a workspace at once: write access to the parent page (or
// to the space for its top level), no locked page, nothing behind a PIN or
// protection password not entered, out of a private space only by who
// manages it, protected pages only where a protection password keeps them
// shut, and nothing in or out of an end-to-end encrypted space.
// page.move checks again; this only keeps refusals out of the list.
import { HttpError } from "./auth";
import { all } from "./db";
import { encryptedPageIds } from "./e2ee-server";
import { lockedPageIds, requireUnlocked } from "./journal-extras";
import { requireMember, requirePage, spaceRole, workspaceRoles } from "./permissions";
import { mayTakeOut } from "./private-spaces";
import { requireProtectionIn } from "./protected-pages";
import type { Identity, Page, Space } from "./types";

export type MovePlaces = {
  // Spaces whose top level takes the pages.
  spaces: string[];
  // Pages the person reads that do not take them.
  refused: string[];
};

const writes = (role: string | null | undefined) => role === "editor" || role === "owner";

// `subtree`: the pages with everything below them (the caller has checked
// that the person may edit the pages themselves).
export async function movePlaces(user: Identity, pages: Page[], subtree: string[], workspaceId: string): Promise<MovePlaces> {
  await requireMember(user, workspaceId);
  // Everything that goes along: editable and unlocked, as page.move asks.
  for (const child of subtree) await requireUnlocked(user, await requirePage(user, child, true, true));
  for (const from of new Set(pages.map((p) => p.workspace_id))) if (from !== workspaceId) await requireMember(user, from, "editor");
  const spaces = await all<Space & { encrypted?: number }>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", workspaceId);
  const sources = [...new Set(pages.map((p) => p.space_id))];
  const encrypted = new Set((await all<{ id: string }>(`SELECT id FROM spaces WHERE encrypted=1 AND id IN (${sources.map(() => "?").join(",")})`, ...sources)).map((s) => s.id));
  // Whether pages may enter the space at all (a page in it or its top level).
  const open = new Set<string>();
  for (const space of spaces) {
    let ok = true;
    for (const from of sources) {
      if (from === space.id) continue;
      if (space.encrypted || encrypted.has(from) || !(await mayTakeOut(user, from, space))) ok = false;
    }
    if (ok && sources.some((from) => from !== space.id))
      try {
        await requireProtectionIn(subtree, space.id);
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        ok = false;
      }
    if (ok) open.add(space.id);
  }
  const { roles } = await workspaceRoles(user, workspaceId);
  const locked = await lockedPageIds(user, workspaceId);
  // Pages of an encrypted space count as locked there; within their own
  // space they can be moved.
  const sealed = await encryptedPageIds(workspaceId);
  const refused: string[] = [];
  for (const p of await all<{ id: string; space_id: string; locked: number }>("SELECT id,space_id,locked FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0", workspaceId)) {
    const role = roles.get(p.id);
    if (!role) continue;
    if (!writes(role) || p.locked || !open.has(p.space_id) || (locked.has(p.id) && !sealed.has(p.id))) refused.push(p.id);
  }
  const top: string[] = [];
  for (const space of spaces) if (open.has(space.id) && writes(await spaceRole(user, space))) top.push(space.id);
  return { spaces: top, refused };
}
