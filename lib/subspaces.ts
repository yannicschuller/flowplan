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
//   as for spaces); "space.overview": description, overview kind, its page,
//   the pinned pages and what its cards show (who may write in the
//   sub-space). GET /api/space-cards: the property values the cards show.
// - "space.delete" of a sub-space with `pagesTo: "parent"`: its pages and
//   sub-spaces go to the parent first (only someone who sees it and may
//   write in the parent); otherwise it goes to the trash with everything
//   below. Restoring brings back what went with it; a sub-space whose
//   parent is in the trash comes back with the parent.
import { z } from "zod";
import { HttpError } from "./auth";
import { all, one, run, sql } from "./db";
import { pageRole, requireMember, spaceRole } from "./permissions";
import { applyMovePlan, moveForeignMeta, parseMetaPlan } from "./meta-scope-server";
import { lockedPageIds } from "./journal-extras";
import { requireProtectedMovable } from "./protected-pages";
import { isEncryptedPage } from "./e2ee-server";
import { isInfoProperty, isLinkProperty } from "./page-properties";
import { pageLinks } from "./page-property-links";
import { contextProperties, valuesOf, workspaceProperties } from "./page-properties-server";
import { CARD_DATES, MAX_CARD_PROPERTIES, OVERVIEWS, SUBSPACE_DEPTH, cardFieldsOf, pinnedIds, type CardFields } from "./subspace-tree";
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

// The sub-spaces an export of `space` takes along (#1708): every one below
// it the person may read (spaceRole()), depth first in the sidebar's order.
// `parentId` is the nearest space above that is in the export too: a
// sub-space someone may read inside one they may not see hangs there, and
// nothing names the hidden one. An encrypted sub-space comes with
// `encrypted`: its content never leaves the server in plaintext, the export
// only says that it is missing.
export type ExportedSubspace = { space: Space; parentId: string; encrypted: boolean };
export async function exportedSubspaces(user: Identity, space: Pick<Space, "id" | "workspace_id">): Promise<ExportedSubspace[]> {
  const stored = await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND parent_id IS NOT NULL ORDER BY position,seq", space.workspace_id);
  const out: ExportedSubspace[] = [];
  const seen = new Set([space.id]);
  const walk = async (storedParent: string, parentId: string) => {
    for (const child of stored) {
      if (child.parent_id !== storedParent || seen.has(child.id)) continue;
      seen.add(child.id);
      const readable = !!(await spaceRole(user, child));
      const encrypted = !!(child as { encrypted?: number }).encrypted;
      if (readable) out.push({ space: child, parentId, encrypted });
      await walk(child.id, readable && !encrypted ? child.id : parentId);
    }
  };
  await walk(space.id, space.id);
  return out;
}

// `ids` with every sub-space below a space among them: what is closed to
// the AI for a space (ai_blocks) is closed in its sub-spaces too. `moved`:
// a space counted where it would lie after a move (lib/space-move.ts).
export async function withSubspaces(ids: Set<string>, moved?: Pick<Space, "id" | "parent_id">): Promise<Set<string>> {
  const out = new Set(ids);
  let children = await all<{ id: string; parent_id: string }>("SELECT id,parent_id FROM spaces WHERE parent_id IS NOT NULL");
  if (moved) children = [...children.filter((c) => c.id !== moved.id), ...(moved.parent_id ? [{ id: moved.id, parent_id: moved.parent_id }] : [])];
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

// What a space must be to be moved at all (canManageSpace() comes first).
export async function requireMovableSpace(user: Identity, space: Space) {
  if (space.deleted_at) throw new HttpError(409, "Den Bereich zuerst wiederherstellen.");
  if ((space as { encrypted?: number }).encrypted) throw new HttpError(409, "Verschlüsselte Bereiche haben keine Unterbereiche.");
  if (!(await spaceRole(user, space))) throw new HttpError(403, "Nur wer den Bereich sehen darf, kann ihn verschieben.");
}

// Whether `space` may go into `parentId` (null: to the top level), and the
// new parent: for its managers who can see it and may write there. Never
// below itself, never deeper than SUBSPACE_DEPTH. lib/space-move.ts asks the
// same for the places it offers, also for a space as it would be after a move.
export async function checkSpaceMove(user: Identity, space: Space, parentId: string | null): Promise<Space | null> {
  await requireMovableSpace(user, space);
  // Out of a private space it inherits from: by who manages that one.
  const { requireTakeOut } = await import("./private-spaces");
  if (parentId === null) {
    if (space.parent_id) await requireTakeOut(user, space, null);
    return null;
  }
  const parent = await subspaceParent(user, space.workspace_id, parentId);
  const above = await storedAncestors(parent);
  if (parent.id === space.id || above.some((s) => s.id === space.id)) throw new HttpError(400, "Ein Bereich kann nicht in sich selbst liegen.");
  if (space.visibility === "team") await requireTakeOut(user, space, parent);
  if (above.length + 1 + (await storedHeight(space.id)) > SUBSPACE_DEPTH) throw new HttpError(409, "Unterbereiche gehen höchstens drei Ebenen tief.");
  return parent;
}

// "space.move" { spaceId, parentId }: a space into another one of the
// workspace, or a sub-space to the top level with parentId null. At the top
// level it keeps who sees it: its own access stays private, an inherited
// one becomes the team's.
export async function moveSubspace(user: Identity, space: Space, parentId: string | null) {
  const parent = await checkSpaceMove(user, space, parentId);
  if (!parent && !space.parent_id) return { ok: true };
  await run("UPDATE spaces SET parent_id=?,version=version+1 WHERE id=?", parent?.id ?? null, space.id);
  return { ok: true };
}

// "space.overview" { spaceId, description?, overview?, overviewPage?, pinned?, cards? }:
// the overview page of a sub-space, by who may write in it. Pages named
// must be readable pages of the sub-space; the properties the cards show
// (#858) must be page properties of the workspace or of this space, not
// one of the computed ones (the cards' date covers those).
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
  let cards: CardFields = cardFieldsOf(space.card_fields);
  if (b.cards !== undefined) {
    const wanted = z
      .object({ tags: z.boolean(), date: z.enum(CARD_DATES), properties: z.array(uuid).max(MAX_CARD_PROPERTIES) })
      .strict()
      .parse(b.cards);
    const properties: string[] = [];
    for (const propertyId of new Set(wanted.properties)) {
      const def = await one<{ type: string }>(
        "SELECT type FROM page_property_defs WHERE id=? AND workspace_id=? AND (space_id IS NULL OR space_id=?)",
        propertyId,
        space.workspace_id,
        space.id,
      );
      if (def && !isInfoProperty(def.type)) properties.push(propertyId);
    }
    cards = { tags: wanted.tags, date: wanted.date, properties };
  }
  await run(
    "UPDATE spaces SET description=?,overview=?,overview_page=?,pinned=?,card_fields=? WHERE id=?",
    description,
    overview,
    overviewPage,
    JSON.stringify(pinned),
    b.cards === undefined ? (space.card_fields ?? null) : JSON.stringify(cards),
    space.id,
  );
  return { ok: true, description, overview, overviewPage, pinned, cards };
}

// GET /api/space-cards?space=…[&properties=id,id] (#858): the values of the
// properties the sub-space's cards show (the stored choice, or the
// properties named – the choice just made, before it is saved), for its
// top-level pages the person may open – no page behind a journal PIN not
// entered, nothing of an end-to-end encrypted space (pages there carry no
// properties), nothing in the trash or archived. Values by page and
// property id; empty ones left out. Properties named must be ones the
// space's pages can have (of the workspace or this space); others are
// left out.
export async function spaceCardValues(user: Identity, spaceId: string, named?: string[]): Promise<{ values: Record<string, Record<string, unknown>> }> {
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
  if (!space || space.deleted_at) throw new HttpError(404, "Bereich nicht gefunden.");
  await requireMember(user, space.workspace_id);
  const properties: string[] = [];
  for (const propertyId of named ? new Set(z.array(uuid).max(MAX_CARD_PROPERTIES).parse(named)) : cardFieldsOf(space.card_fields).properties)
    if (await one("SELECT 1 FROM page_property_defs WHERE id=? AND workspace_id=? AND (space_id IS NULL OR space_id=?)", propertyId, space.workspace_id, space.id))
      properties.push(propertyId);
  const values: Record<string, Record<string, unknown>> = {};
  if (!properties.length || (await isEncryptedPage({ space_id: space.id }))) return { values };
  const locked = await lockedPageIds(user, space.workspace_id);
  const pages = await all<Page>(
    "SELECT * FROM pages WHERE space_id=? AND parent_id IS NULL AND parent_row_id IS NULL AND deleted_at IS NULL AND archived_at IS NULL AND COALESCE(synced,0)=0 AND template_draft IS NULL",
    space.id,
  );
  const readable = new Set<string>();
  for (const p of pages) if (!locked.has(p.id) && (await pageRole(user, p))) readable.add(p.id);
  if (!readable.size) return { values };
  for (const v of await all<{ page_id: string; property_id: string; value: string }>(
    `SELECT v.page_id,v.property_id,v.value FROM page_property_values v JOIN pages p ON p.id=v.page_id WHERE p.space_id=? AND v.property_id IN (${properties.map(() => "?").join(",")})`,
    space.id,
    ...properties,
  )) {
    if (!readable.has(v.page_id)) continue;
    try {
      (values[v.page_id] ||= {})[v.property_id] = JSON.parse(v.value);
    } catch {}
  }
  await linkTexts(user, space, properties, [...readable], values);
  return { values };
}
// One property for the start page's "In deinem Arbeitsbereich" (#2121,
// lib/home-widgets.ts): the same values, of every space whose top-level
// pages have one (or of the one space named), by page id. A property that is
// gone or of another workspace has none.
export async function topPageValues(user: Identity, workspaceId: string, propertyId: string, spaceId?: string): Promise<Record<string, unknown>> {
  const def = (await workspaceProperties(workspaceId)).find((d) => d.id === propertyId);
  if (!def || isInfoProperty(def.type)) return {};
  // A rollup has its value where its relation has one.
  const stored = def.type === "rollup" ? def.relationField : def.id;
  const spaces = await all<{ id: string }>(
    `SELECT DISTINCT s.id FROM page_property_values v JOIN pages p ON p.id=v.page_id JOIN spaces s ON s.id=p.space_id
     WHERE v.property_id=? AND s.workspace_id=? AND s.deleted_at IS NULL AND p.parent_id IS NULL AND p.deleted_at IS NULL${spaceId ? " AND s.id=?" : ""}`,
    stored ?? "",
    workspaceId,
    ...(spaceId ? [spaceId] : []),
  );
  const out: Record<string, unknown> = {};
  for (const space of spaces)
    for (const [pageId, values] of Object.entries((await spaceCardValues(user, space.id, [def.id])).values)) out[pageId] = values[def.id];
  return out;
}
// Relations and rollups among them as text: the linked records' titles and
// the results as this person reads them (#1972).
async function linkTexts(user: Identity, space: Space, properties: string[], pageIds: string[], values: Record<string, Record<string, unknown>>) {
  const defs = await contextProperties(space.workspace_id, space.id);
  const wanted = defs.filter((d) => properties.includes(d.id) && isLinkProperty(d.type));
  if (!wanted.length) return;
  const relations = await valuesOf(defs.filter((d) => d.type === "relation").map((d) => d.id));
  const links = (await pageLinks(user, space.workspace_id, defs, pageIds.map((id) => ({ id, values: relations.get(id) ?? {} }))))!;
  for (const pageId of pageIds)
    for (const def of wanted) {
      const linked = relations.get(pageId)?.[def.type === "rollup" ? (def.relationField ?? "") : def.id];
      const text = linked === undefined ? "" : def.type === "rollup" ? links.text(def, pageId) : links.titles(def, linked).join(", ");
      if (text) (values[pageId] ||= {})[def.id] = text;
      else delete values[pageId]?.[def.id];
    }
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
  // Protected pages (#950): only unlocked, only into a parent with a
  // protection password.
  await requireProtectedMovable(user, ids, parent.id);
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
