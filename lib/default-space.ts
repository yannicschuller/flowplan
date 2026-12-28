// "Bereich für neue Seiten" (Settings → Spaces, #1889): the space a person's
// new pages start in, per workspace, wherever nothing names another one – the
// "+" of a space and sub-pages keep theirs. Without one the open page's space
// counts, else the first of the whole team (components/workspace-app.tsx).
import { one, run } from "./db";
import { HttpError } from "./auth";
import { requireMember, writableSpaceIds } from "./permissions";
import type { Identity, Space } from "./types";

const writable = async (user: Identity, workspaceId: string, space: Space | undefined) =>
  !!space && !space.deleted_at && (await writableSpaceIds(user, workspaceId, [space])).includes(space.id);

// null: none chosen, or one the person cannot write in any more (it counts
// again once they can).
export async function defaultSpace(user: Identity, workspaceId: string): Promise<string | null> {
  const space = await one<Space>("SELECT s.* FROM default_spaces d JOIN spaces s ON s.id=d.space_id WHERE d.user_id=? AND d.workspace_id=?", user.id, workspaceId);
  return (await writable(user, workspaceId, space)) ? space!.id : null;
}

export async function setDefaultSpace(user: Identity, workspaceId: string, spaceId: string | null) {
  await requireMember(user, workspaceId);
  if (!spaceId) {
    await run("DELETE FROM default_spaces WHERE user_id=? AND workspace_id=?", user.id, workspaceId);
    return { defaultSpace: null };
  }
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", spaceId, workspaceId);
  // The same answer for a space one does not see and one that does not exist.
  if (!(await writable(user, workspaceId, space))) throw new HttpError(404, "Bereich nicht gefunden.");
  await run(
    "INSERT INTO default_spaces(user_id,workspace_id,space_id) VALUES(?,?,?) ON CONFLICT(user_id,workspace_id) DO UPDATE SET space_id=excluded.space_id",
    user.id,
    workspaceId,
    spaceId,
  );
  return { defaultSpace: spaceId };
}
