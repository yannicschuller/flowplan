// The order of spaces in a workspace (schema 67, issue #48). spaces.position
// is a fractional sort key like pages.position; every list of spaces shown
// to people sorts by SPACE_ORDER. New spaces go to the end (the trigger
// spaces_position_insert in modules/platform/db.ts), a space restored from the trash keeps
// its old place (its position never changes while it is there), a duplicate
// goes right after its original.
//
// "space.reorder" { workspaceId, order: [spaceIds] }: workspace owners send
// the spaces they see in the sidebar in their new order. Only those get new
// positions – between their new neighbours, so spaces the caller cannot see
// (private spaces of others, encrypted spaces without access, the trash)
// keep theirs. Their ids and names never appear in the request or the answer.
//
// "space.reorderChildren" { parentId, order: [spaceIds] } (#909): the
// sub-spaces directly in one space, by whoever may write in that space (as
// for its pages). `order` lists the sub-spaces of the parent the caller sees
// in the sidebar; they get new positions among their siblings only (the
// same spaces.position, so the sidebar, the overview and every other list
// follow). An unknown parent, one the caller cannot see and any id that is
// not a visible sub-space of it answer the same 404. Reordering never moves
// a sub-space into another space (that is "space.move").
import { z } from "zod";
import { asc, eq, type SQL } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requireMember, spaceRole, workspaceRoles } from "./permissions";
import type { Identity, Page, Space } from "@/modules/shared/types";
import { filterAsync, forEachAsync, someAsync } from "@/modules/shared/each-async";
import { treeChanged } from "@/modules/workspaces/workspace-live";

// ORDER BY for every query that lists spaces for people.
export const SPACE_ORDER = "position,seq";

type Slot = { id: string; position: number | null };

// SPACE_ORDER for the query builder.
const spaceOrder = () => [asc(spacesTable.position), asc(spacesTable.seq)];
// The ids and positions of the spaces matching `where`, in their order.
const slotRows = async (where: SQL): Promise<Slot[]> =>
  await orm.select({ id: spacesTable.id, position: spacesTable.position }).from(spacesTable).where(where).orderBy(...spaceOrder());
const setPosition = async (id: string, position: number) => await orm.update(spacesTable).set({ position }).where(eq(spacesTable.id, id));

// The spaces of a workspace someone sees in the sidebar: those they may
// read, and those holding a page shared with them. `pageSpaces` are the
// spaces of the readable pages when the caller already knows them.
export async function visibleSpaces(user: Identity, workspaceId: string, pageSpaces?: Set<string>): Promise<Space[]> {
  const spaces = await all<Space>(`SELECT * FROM spaces WHERE workspace_id=? ORDER BY ${SPACE_ORDER}`, workspaceId);
  if (!pageSpaces) await workspaceRoles(user, workspaceId);
  return await filterAsync(spaces, async (s) => {
    if (await spaceRole(user, s)) return true;
    if (pageSpaces) return pageSpaces.has(s.id);
    if (s.deleted_at) return false;
    return await someAsync(await all<Page>("SELECT * FROM pages WHERE space_id=? AND synced=0", s.id), async (p) => await pageRole(user, p));
  });
}

// New positions for `order` (the visible spaces in their new order) among
// all spaces of the workspace (`slots`, sorted, with distinct positions).
// The longest run of spaces already in the right relative order keeps its
// positions; every other one gets a position between its new neighbours.
// Only changed positions are returned. null: the gaps are too small – the
// caller spreads the positions out and asks again.
export function reorderPositions(slots: Slot[], order: string[]): Map<string, number> | null {
  const position = new Map(slots.map((s) => [s.id, s.position ?? 0]));
  const values = order.map((id) => position.get(id)!);
  // Longest strictly increasing subsequence (patience sorting).
  const tails: number[] = [],
    previous: number[] = values.map(() => -1);
  values.forEach((value, i) => {
    let lo = 0,
      hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]] < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const kept = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) kept.add(i);
  const changes = new Map<string, number>();
  let before = -Infinity;
  for (let i = 0; i < order.length; ) {
    if (kept.has(i)) {
      before = values[i];
      i++;
      continue;
    }
    // A run of spaces to place between `before` and the next kept one.
    let end = i;
    while (end < order.length && !kept.has(end)) end++;
    const after = end < order.length ? values[end] : Infinity,
      count = end - i;
    for (let k = 1; k <= count; k++) {
      const value =
        before === -Infinity && after === Infinity
          ? k
          : before === -Infinity
            ? after - (count - k + 1)
            : after === Infinity
              ? before + k
              : before + ((after - before) * k) / (count + 1);
      if (!Number.isFinite(value)) return null;
      changes.set(order[i + k - 1], value);
    }
    if (before !== -Infinity && after !== Infinity && (after - before) / (count + 1) < 1e-9) return null;
    before = changes.get(order[end - 1])!;
    i = end;
  }
  return changes;
}

// All spaces of a workspace in their order, with distinct positions: ties
// and missing values (data from before, imports) are spread out to 1…n first.
async function slots(workspaceId: string, spread = false): Promise<Slot[]> {
  return await spreadSlots(await slotRows(eq(spacesTable.workspace_id, workspaceId)), spread);
}
// The same for the sub-spaces directly in one space (trash included): only
// their order among each other counts.
async function childSlots(parentId: string, spread = false): Promise<Slot[]> {
  return await spreadSlots(await slotRows(eq(spacesTable.parent_id, parentId)), spread);
}
async function spreadSlots(list: Slot[], spread: boolean): Promise<Slot[]> {
  const distinct = list.every((s, i) => s.position !== null && (i === 0 || s.position > list[i - 1].position!));
  if (distinct && !spread) return list;
  await forEachAsync(list, async (s, i) => {
    s.position = i + 1;
    await setPosition(s.id, i + 1);
  });
  return list;
}

const reorderInput = z.object({
  workspaceId: z.uuid(),
  order: z.array(z.uuid()).min(1).max(1000),
});
export async function reorderSpaces(user: Identity, input: { workspaceId?: unknown; order?: unknown }) {
  const { workspaceId, order } = reorderInput.parse(input);
  await requireMember(user, workspaceId, "owner");
  if (new Set(order).size !== order.length) throw new HttpError(400, "Ein Bereich steht mehrfach in der Reihenfolge.");
  const visible = (await visibleSpaces(user, workspaceId)).filter((s) => !s.deleted_at);
  const ids = new Set(visible.map((s) => s.id));
  // Unknown and hidden spaces get the same answer: nothing tells them apart.
  if (order.some((id) => !ids.has(id))) throw new HttpError(404, "Bereich nicht gefunden.");
  // Visible spaces the request leaves out (created meanwhile) keep their place.
  let changes = reorderPositions(await slots(workspaceId), order);
  if (!changes) changes = reorderPositions(await slots(workspaceId, true), order);
  if (!changes) throw new HttpError(409, "Die Reihenfolge ließ sich nicht speichern. Bitte neu laden.");
  for (const [id, position] of changes) await setPosition(id, position);
  return {
    ok: true as const,
    order: (await slotRows(eq(spacesTable.workspace_id, workspaceId)))
      .map((s) => s.id)
      .filter((id) => ids.has(id)),
  };
}

const reorderChildrenInput = z.object({
  parentId: z.uuid(),
  order: z.array(z.uuid()).min(1).max(1000),
});
export async function reorderChildSpaces(user: Identity, input: { parentId?: unknown; order?: unknown }) {
  const { parentId, order } = reorderChildrenInput.parse(input);
  const parent = await one<Space>("SELECT * FROM spaces WHERE id=?", parentId);
  const role = parent && !parent.deleted_at ? await spaceRole(user, parent) : null;
  // Unknown and hidden spaces get the same answer.
  if (!parent || !role) throw new HttpError(404, "Bereich nicht gefunden.");
  if (role !== "editor" && role !== "owner") throw new HttpError(403, "Keine Schreibrechte in diesem Bereich.");
  if (new Set(order).size !== order.length) throw new HttpError(400, "Ein Bereich steht mehrfach in der Reihenfolge.");
  // The sub-spaces of the parent the caller sees in the sidebar.
  const ids = new Set(
    (await visibleSpaces(user, parent.workspace_id)).filter((s) => s.parent_id === parent.id && !s.deleted_at).map((s) => s.id),
  );
  if (order.some((id) => !ids.has(id))) throw new HttpError(404, "Bereich nicht gefunden.");
  let changes = reorderPositions(await childSlots(parent.id), order);
  if (!changes) changes = reorderPositions(await childSlots(parent.id, true), order);
  if (!changes) throw new HttpError(409, "Die Reihenfolge ließ sich nicht speichern. Bitte neu laden.");
  for (const [id, position] of changes) await setPosition(id, position);
  // Other members' sidebars ask for the new order.
  if (changes.size) treeChanged(parent.workspace_id);
  return {
    ok: true as const,
    order: (await slotRows(eq(spacesTable.parent_id, parent.id))).map((s) => s.id).filter((id) => ids.has(id)),
  };
}

// A duplicate goes right after its original (before the next space, seen or
// not). Called right after the copy's row exists.
export async function placeAfter(spaceId: string, originalId: string) {
  const [original] = await orm.select({ workspace_id: spacesTable.workspace_id }).from(spacesTable).where(eq(spacesTable.id, originalId)).limit(1);
  if (!original || original.workspace_id === null) return;
  let list = (await slots(original.workspace_id)).filter((s) => s.id !== spaceId);
  let at = list.findIndex((s) => s.id === originalId);
  const between = () => {
    const before = list[at].position!,
      after = list[at + 1]?.position;
    return after === undefined || after === null ? before + 1 : (before + after) / 2;
  };
  let position = between();
  if (list[at + 1] && (position <= list[at].position! || position >= list[at + 1].position!)) {
    list = (await slots(original.workspace_id, true)).filter((s) => s.id !== spaceId);
    at = list.findIndex((s) => s.id === originalId);
    position = between();
  }
  await setPosition(spaceId, position);
}
