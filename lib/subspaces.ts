// Sub-spaces (#818), server side: a space inside a space (spaces.parent_id,
// schema 154), at most SUBSPACE_DEPTH levels deep. The shared, pure part
// is lib/subspace-tree.ts.
//
// Access is the space access of lib/permissions.ts spaceRole(): a
// sub-space with visibility "team" inherits its parent's role, one with
// "private" has its own (owner and grants – it may be narrower than the
// parent's). Every check of pages (pageRole(), workspaceRoles()) goes
// through it, so the sidebar, search, links, mentions, embeds, exports,
// the API and the trash follow without code of their own.
//
// - "space.create" with `parentId`: a new sub-space (inherited access) –
//   by whoever may write in the parent, not in an encrypted space.
// - "space.update" with `private`: own access or the parent's (managers,
//   as for spaces); "space.overview": description, overview kind, its page
//   and the pinned pages (who may write in the sub-space).
// - "space.delete" of a sub-space with `pagesTo: "parent"`: its pages and
//   sub-spaces go to the parent first (only someone who sees it and may
//   write in the parent); otherwise it goes to the trash with everything
//   below. Restoring brings back what went with it; a sub-space whose
//   parent is in the trash comes back with the parent.
import { z } from "zod";
import { HttpError } from "./auth";
import { all, one, run, sql } from "./db";
import { spaceRole } from "./permissions";
import { applyMovePlan, moveForeignMeta, parseMetaPlan } from "./meta-scope-server";
import { OVERVIEWS, SUBSPACE_DEPTH, pinnedIds } from "./subspace-tree";
import type { Identity, Page, Space } from "./types";

const uuid = z.string().uuid();
const json = (list: string[]) => JSON.stringify(list);
const writes = (role: string | null) => role === "editor" || role === "owner";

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

// Every sub-space below `spaceId`, trash included, children first.
export async function storedDescendants(spaceId: string): Promise<Space[]> {
  const out: Space[] = [];
  const seen = new Set([spaceId]);
  for (let level = [spaceId]; level.length && out.length < 5000; ) {
    const next = (await all<Space>(`SELECT * FROM spaces WHERE parent_id IN ${sql.jsonValues()} ORDER BY position,seq`, json(level))).filter((s) => !seen.has(s.id));
    for (const s of next) seen.add(s.id);
    out.push(...next);
    level = next.map((s) => s.id);
  }
  return out;
}

// `ids` with every sub-space below a space among them: what is closed to
// the AI for a space (ai_blocks) is closed in its sub-spaces too.
export async function withSubspaces(ids: Set<string>): Promise<Set<string>> {
  const out = new Set(ids);
  const children = await all<{ id: string; parent_id: string }>("SELECT id,parent_id FROM spaces WHERE parent_id IS NOT NULL");
  for (let grew = true, round = 0; grew && round <= SUBSPACE_DEPTH + 1; round++) {
    grew = false;
    for (const c of children)
      if (out.has(c.parent_id) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
  }
  return out;
}

// How many levels of sub-spaces lie below `spaceId` (0: none).
async function storedHeight(spaceId: string): Promise<number> {
  const below = await storedDescendants(spaceId);
  const depth = new Map<string, number>([[spaceId, 0]]);
  let height = 0;
  for (const s of below) {
    const d = (depth.get(s.parent_id!) ?? 0) + 1;
    depth.set(s.id, d);
    height = Math.max(height, d);
  }
  return height;
}

// The parent of a new sub-space, checked: in the workspace, not in the
// trash, writable for the person, not encrypted and not too deep.
export async function subspaceParent(user: Identity, workspaceId: string, parentId: unknown): Promise<Space> {
  const parent = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", uuid.parse(parentId), workspaceId);
  if (!parent || parent.deleted_at) throw new HttpError(404, "Bereich nicht gefunden.");
  if (!writes(await spaceRole(user, parent))) throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
  const above = await storedAncestors(parent);
  if ([parent, ...above].some((s) => (s as { encrypted?: number }).encrypted))
    throw new HttpError(409, "Verschlüsselte Bereiche haben keine Unterbereiche.");
  if (above.length + 1 > SUBSPACE_DEPTH) throw new HttpError(409, "Unterbereiche gehen höchstens drei Ebenen tief.");
  return parent;
}

// "space.move" { spaceId, parentId }: a sub-space into another space of the
// workspace (or a sub-space to the top level with parentId null) – by its
// managers who can see it and may write in the new parent. Never below
// itself, never deeper than SUBSPACE_DEPTH.
export async function moveSubspace(user: Identity, space: Space, parentId: unknown) {
  if (space.deleted_at) throw new HttpError(409, "Den Bereich zuerst wiederherstellen.");
  if ((space as { encrypted?: number }).encrypted) throw new HttpError(409, "Verschlüsselte Bereiche haben keine Unterbereiche.");
  if (!(await spaceRole(user, space))) throw new HttpError(403, "Nur wer den Bereich sehen darf, kann ihn verschieben.");
  if (parentId === null) {
    if (!space.parent_id) return { ok: true };
    // At the top level it keeps who sees it: its own access stays private,
    // an inherited one becomes the team's – only for who manages the workspace.
    await run("UPDATE spaces SET parent_id=NULL,version=version+1 WHERE id=?", space.id);
    return { ok: true };
  }
  const parent = await subspaceParent(user, space.workspace_id, parentId);
  if (parent.id === space.id || (await storedAncestors(parent)).some((s) => s.id === space.id))
    throw new HttpError(400, "Ein Bereich kann nicht in sich selbst liegen.");
  const depth = (await storedAncestors(parent)).length + 1;
  if (depth + (await storedHeight(space.id)) > SUBSPACE_DEPTH) throw new HttpError(409, "Unterbereiche gehen höchstens drei Ebenen tief.");
  await run("UPDATE spaces SET parent_id=?,version=version+1 WHERE id=?", parent.id, space.id);
  return { ok: true };
}

// "space.overview" { spaceId, description?, overview?, overviewPage?, pinned? }:
// the overview page of a sub-space, by who may write in it. Pages named
// must be readable pages of the sub-space.
export async function saveSpaceOverview(user: Identity, b: Record<string, unknown>) {
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", uuid.parse(b.spaceId));
  if (!space || space.deleted_at) throw new HttpError(404, "Bereich nicht gefunden.");
  if (!writes(await spaceRole(user, space))) throw new HttpError(403, "Keine Schreibrechte in diesem Bereich.");
  const own = async (pageId: string) =>
    !!(await one("SELECT 1 FROM pages WHERE id=? AND space_id=? AND deleted_at IS NULL", pageId, space.id));
  const description = b.description === undefined ? (space.description ?? "") : z.string().max(2000).parse(b.description).trim();
  const overview = b.overview === undefined ? (space.overview ?? "wiki") : z.enum(OVERVIEWS).parse(b.overview);
  let overviewPage = b.overviewPage === undefined ? (space.overview_page ?? null) : b.overviewPage === null ? null : uuid.parse(b.overviewPage);
  if (overviewPage && b.overviewPage !== undefined && !(await own(overviewPage))) throw new HttpError(400, "Die Seite liegt nicht in diesem Bereich.");
  if (overview === "page" && !overviewPage) throw new HttpError(400, "Wähle die Seite für die Übersicht.");
  if (overview !== "page" && b.overviewPage === undefined) overviewPage = space.overview_page ?? null;
  let pinned = pinnedIds(space.pinned);
  if (b.pinned !== undefined) {
    const wanted = z.array(uuid).max(24).parse(b.pinned);
    pinned = [];
    for (const pageId of new Set(wanted)) if (await own(pageId)) pinned.push(pageId);
  }
  await run(
    "UPDATE spaces SET description=?,overview=?,overview_page=?,pinned=? WHERE id=?",
    description,
    overview,
    overviewPage,
    JSON.stringify(pinned),
    space.id,
  );
  return { ok: true, description, overview, overviewPage, pinned };
}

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
  const target = { workspaceId: parent.workspace_id, spaceId: parent.id };
  const foreign = await moveForeignMeta(ids, target);
  await applyMovePlan(user, ids, foreign, parseMetaPlan("auto"), target);
  // Its top-level pages after the parent's.
  const end = Number((await one<{ n: number | null }>("SELECT MAX(position) n FROM pages WHERE space_id=? AND parent_id IS NULL", parent.id))?.n ?? 0);
  let at = end;
  for (const p of pages.filter((p) => !p.parent_id).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)))
    await run("UPDATE pages SET position=? WHERE id=?", ++at, p.id);
  await run("UPDATE pages SET space_id=? WHERE space_id=?", parent.id, space.id);
  await run("UPDATE spaces SET parent_id=?,version=version+1 WHERE parent_id=?", parent.id, space.id);
  // Pinned pages and the overview page that moved stay readable there.
  return { moved: ids.length };
}
