// Every sub-space below a space, and emptying a sub-space into its
// parent (./subspaces.ts): cut verbatim out of ./subspaces.ts, which
// re-exports both, so that deleting a space
// (./workspace-lifecycle.ts manageSpace) need not load the sub-space
// commands (cards, overview, e2ee).
import { and, eq, isNull, max, sql as q } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { HttpError } from "@/modules/platform/http-error";
import { spaceRole } from "./permissions";
import { spaceContentSteps } from "./space-content-registry";
import { requireProtectedMovable } from "./protected-move";
import type { Identity, Page, Space } from "@/modules/shared/types";

const writes = (role: string | null) => role === "editor" || role === "owner";
// A space's parent set, its version counted up.
const setParent = (parentId: string | null) => ({ parent_id: parentId, version: q`${spacesTable.version} + 1` });


// "space.delete" of a sub-space with pagesTo "parent": its pages (with
// what is in its trash) and its sub-spaces go to the parent, so only the
// empty sub-space goes to the trash. Moving opens the pages to whoever
// sees the parent: only for who sees the sub-space and writes in the
// parent (managing never opens it). Tags and properties of the sub-space
// are mapped onto the parent's or copied there.
export async function emptyIntoParent(user: Identity, space: Space) {
  const parent = space.parent_id ? await one<Space>("SELECT * FROM spaces WHERE id=?", space.parent_id) : undefined;
  if (!parent || parent.deleted_at) throw new HttpError(409, "Der übergeordnete Bereich fehlt.");
  if (!(await spaceRole(user, space))) throw new HttpError(403, "Nur wer den Unterbereich sehen darf, kann seine Seiten verschieben.");
  if (!writes(await spaceRole(user, parent))) throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
  const pages = await all<Page>("SELECT * FROM pages WHERE space_id=?", space.id);
  const ids = pages.map((p) => p.id);
  // Protected pages (#950): only unlocked, only into a parent with a
  // protection password.
  await requireProtectedMovable(user, ids, parent.id);
  const target = { workspaceId: parent.workspace_id, spaceId: parent.id };
  await spaceContentSteps().mapForeignMeta(user, ids, target);
  // Its top-level pages after the parent's.
  const end = Number((await orm.select({ n: max(pagesTable.position) }).from(pagesTable).where(and(eq(pagesTable.space_id, parent.id), isNull(pagesTable.parent_id))))[0]?.n ?? 0);
  let at = end;
  for (const p of pages.filter((p) => !p.parent_id).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)))
    await orm.update(pagesTable).set({ position: ++at }).where(eq(pagesTable.id, p.id));
  await orm.update(pagesTable).set({ space_id: parent.id }).where(eq(pagesTable.space_id, space.id));
  await orm.update(spacesTable).set(setParent(parent.id)).where(eq(spacesTable.parent_id, space.id));
  // Pinned pages and the overview page that moved stay readable there.
  return { moved: ids.length };
}
