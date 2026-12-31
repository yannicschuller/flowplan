// The tab sets of a person in a workspace (#1961, lib/tab-sets.ts), table
// tab_sets: sent with the bootstrap, so every device of the person has them;
// nobody else sees them. They go with the account, the membership and the
// workspace.
//
//   tabSet.create  { workspaceId, name, layout }
//   tabSet.update  { id, name?, layout? }
//   tabSet.delete  { id }
//
// A set names pages by id only. Pages the person cannot read are left out,
// both of what is stored and of what is answered: a page whose rights were
// taken away is not even named, and is back once they can read it again.
import { z } from "zod";
import { HttpError } from "./auth";
import { all, id as newId, one, run } from "./db";
import { parsePageLocation } from "./page-location";
import { requireMember, workspaceRoles } from "./permissions";
import { cleanTabSet, MAX_TAB_SET_LENGTH, MAX_TAB_SET_NAME, MAX_TAB_SETS, NO_TABS, type TabSet } from "./tab-sets";
import type { Identity } from "./types";

type Row = { id: string; user_id: string; workspace_id: string; name: string; layout: string };
const name = z
  .string()
  .transform((text) => text.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1).max(MAX_TAB_SET_NAME));
export const tabSetCreateInput = z.object({ workspaceId: z.uuid(), name, layout: z.unknown() });
export const tabSetUpdateInput = z.object({ id: z.uuid(), name: name.optional(), layout: z.unknown().optional() });
export const tabSetDeleteInput = z.object({ id: z.uuid() });

const parse = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};
// Places other than pages (Home, a chat …) check rights when they open.
const readablePlace = (readable: (pageId: string) => boolean) => (place: string) => {
  if (!place.startsWith("page=")) return true;
  const page = parsePageLocation(place)?.pageId;
  return !!page && readable(page);
};
const rowsOf = async (userId: string, workspaceId: string) => await all<Row>("SELECT * FROM tab_sets WHERE user_id=? AND workspace_id=? ORDER BY created_at,id", userId, workspaceId);

// `pages`: those the person may read (the bootstrap has them).
export async function tabSets(user: Pick<Identity, "id">, workspaceId: string, pages: readonly { id: string }[]): Promise<TabSet[]> {
  const rows = await rowsOf(user.id, workspaceId);
  if (!rows.length) return [];
  const readable = new Set(pages.map((p) => p.id));
  const valid = readablePlace((page) => readable.has(page));
  return rows.map((row) => ({ id: row.id, name: row.name, layout: cleanTabSet(parse(row.layout), valid) ?? NO_TABS }));
}

async function stored(user: Identity, workspaceId: string, layout: unknown) {
  const { roles } = await workspaceRoles(user, workspaceId);
  const clean = cleanTabSet(layout, readablePlace((page) => !!roles.get(page)));
  if (!clean) throw new HttpError(400, "Es ist kein Tab offen, der sich speichern lässt.");
  const json = JSON.stringify(clean);
  if (json.length > MAX_TAB_SET_LENGTH) throw new HttpError(413, "Das sind zu viele Tabs für ein Tab-Set.");
  return json;
}
async function ownSet(user: Identity, id: string) {
  const row = await one<Row>("SELECT * FROM tab_sets WHERE id=? AND user_id=?", id, user.id);
  if (!row) throw new HttpError(404, "Tab-Set nicht gefunden.");
  await requireMember(user, row.workspace_id);
  return row;
}
async function insert(userId: string, workspaceId: string, name: string, json: string) {
  const id = newId();
  const now = Date.now();
  await run("INSERT INTO tab_sets(id,user_id,workspace_id,name,layout,created_at,updated_at) VALUES(?,?,?,?,?,?,?)", id, userId, workspaceId, name, json, now, now);
  return id;
}

export async function createTabSet(user: Identity, raw: unknown) {
  const input = tabSetCreateInput.parse(raw);
  await requireMember(user, input.workspaceId);
  const json = await stored(user, input.workspaceId, input.layout);
  if ((await rowsOf(user.id, input.workspaceId)).length >= MAX_TAB_SETS) throw new HttpError(409, `Höchstens ${MAX_TAB_SETS} Tab-Sets je Person und Arbeitsbereich.`);
  return { id: await insert(user.id, input.workspaceId, input.name, json) };
}
export async function updateTabSet(user: Identity, raw: unknown) {
  const input = tabSetUpdateInput.parse(raw);
  const row = await ownSet(user, input.id);
  const json = input.layout === undefined ? row.layout : await stored(user, row.workspace_id, input.layout);
  await run("UPDATE tab_sets SET name=?,layout=?,updated_at=? WHERE id=?", input.name ?? row.name, json, Date.now(), row.id);
}
export async function deleteTabSet(user: Identity, raw: unknown) {
  const row = await ownSet(user, tabSetDeleteInput.parse(raw).id);
  await run("DELETE FROM tab_sets WHERE id=?", row.id);
}

// ---- The workspace's archive (lib/archive.ts) ----

export async function exportTabSets(user: Identity, workspaceId: string, pages: readonly { id: string }[]) {
  const sets = (await tabSets(user, workspaceId, pages)).filter((set) => set.layout.frames.length);
  return sets.length ? { tabSets: sets.map(({ name, layout }) => ({ name, layout })) } : {};
}
const archived = z.array(z.object({ name, layout: z.unknown() })).max(MAX_TAB_SETS);
const ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
// The sets of the person who exported, with the ids of the imported pages,
// records and spaces; a place naming anything else is left out.
export async function importTabSets(userId: string, workspaceId: string, raw: unknown, maps: readonly ReadonlyMap<string, string>[]) {
  const sets = archived.safeParse(raw);
  if (!sets.success) return;
  const ids = new Map(maps.flatMap((map) => [...map]));
  const there = (await rowsOf(userId, workspaceId)).length;
  for (const set of sets.data.slice(0, Math.max(0, MAX_TAB_SETS - there))) {
    // Checked first (the places in their one form), then the ids.
    const known = cleanTabSet(set.layout, (place) => (place.match(ID) ?? []).every((id) => ids.has(id)));
    const json = known && JSON.stringify(known, (key, value) => (key === "stack" ? (value as string[]).map((place) => place.replace(ID, (id) => ids.get(id)!)) : value));
    if (json && json.length <= MAX_TAB_SET_LENGTH) await insert(userId, workspaceId, set.name, json);
  }
}
