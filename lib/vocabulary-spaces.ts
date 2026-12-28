// The spaces a vocabulary applies in (#1879, lib/vocabulary.ts `spaces`),
// server side: what a person is told of them, and what they may choose.
//
// Nobody learns of a space they cannot see: its id is left out for them, a
// flag says that there are others. Saving keeps those, so an editor who sees
// only some of the spaces does not drop the rest unnoticed; choosing "the
// whole workspace" does. A chosen space brings its sub-spaces along. One in
// the trash marks nothing and counts again once restored.
import { HttpError } from "./auth";
import { all, run, sql } from "./db";
import { settingsSchema, type DatabaseSettings } from "./database-settings-schema";
import { visibleSpaces } from "./space-order";
import { spaceDescendants } from "./subspace-tree";
import type { Identity, Page, Space } from "./types";
import type { ShownVocabularySettings, VocabularySettings } from "./vocabulary";

const encrypted = (space: Space) => !!(space as Space & { encrypted?: number }).encrypted;

// Where the terms are marked for this person: the chosen spaces with
// everything below them, as far as they see them. undefined: everywhere.
export async function vocabularySpacesFor(user: Identity, workspaceId: string, chosen: readonly string[] | undefined): Promise<string[] | undefined> {
  if (!chosen) return undefined;
  if (!chosen.length) return [];
  const live = await all<Space>("SELECT id,parent_id FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", workspaceId);
  const wanted = new Set(chosen.flatMap((id) => (live.some((s) => s.id === id) ? [id, ...spaceDescendants(live, id).map((s) => s.id)] : [])));
  return (await visibleSpaces(user, workspaceId)).filter((s) => wanted.has(s.id) && !encrypted(s)).map((s) => s.id);
}

const stillThere = async (workspaceId: string, ids: readonly string[]) =>
  ids.length ? new Set((await all<{ id: string }>(`SELECT id FROM spaces WHERE workspace_id=? AND id IN ${sql.jsonValues()}`, workspaceId, JSON.stringify(ids))).map((s) => s.id)) : new Set<string>();

// The settings of a database as this person gets them.
export async function shownVocabularySpaces<S extends DatabaseSettings>(user: Identity, page: Pick<Page, "workspace_id">, settings: S): Promise<S> {
  const chosen = settings.vocabulary?.spaces;
  if (!chosen?.length) return settings;
  const visible = new Set((await visibleSpaces(user, page.workspace_id)).map((s) => s.id));
  const there = await stillThere(page.workspace_id, chosen);
  const vocabulary: ShownVocabularySettings = { ...settings.vocabulary!, spaces: chosen.filter((id) => visible.has(id)) };
  if (chosen.some((id) => there.has(id) && !visible.has(id))) vocabulary.otherSpaces = true;
  return { ...settings, vocabulary };
}

// What is stored when this person saves `next`: every space they choose is
// one they see, not encrypted (nothing is marked there); chosen before and
// not theirs to see stays, gone for good goes.
export async function checkVocabularySpaces(user: Identity, page: Pick<Page, "workspace_id">, next: VocabularySettings, stored: VocabularySettings | undefined): Promise<void> {
  if (!next.spaces) return;
  const before = stored?.spaces ?? [];
  const spaces = await visibleSpaces(user, page.workspace_id);
  const visible = new Set(spaces.map((s) => s.id));
  const choosable = new Set(spaces.filter((s) => !encrypted(s)).map((s) => s.id));
  if (next.spaces.some((id) => !choosable.has(id) && !before.includes(id)))
    throw new HttpError(400, "Ein gewählter Bereich wurde nicht gefunden oder ist verschlüsselt.");
  const there = await stillThere(page.workspace_id, [...before, ...next.spaces]);
  const kept = [...new Set([...next.spaces, ...before.filter((id) => !visible.has(id))])].filter((id) => there.has(id));
  // Nothing left: only when the chosen ones were deleted, never by choice.
  if (!kept.length && !(stored?.spaces && !before.some((id) => there.has(id)))) throw new HttpError(400, "Wähle mindestens einen Bereich.");
  next.spaces = kept;
}

// Databases that moved to another workspace, or came from an archive: the
// spaces of the old one mean nothing there. Those `map` knows are kept, and
// without any the vocabulary applies in the whole workspace – never in
// none, unnoticed.
export function moveVocabularySpaces(vocabulary: VocabularySettings | undefined, map?: ReadonlyMap<string, string>) {
  if (!vocabulary?.spaces) return;
  const spaces = vocabulary.spaces.flatMap((id) => (map?.has(id) ? [map.get(id)!] : []));
  if (spaces.length) vocabulary.spaces = spaces;
  else delete vocabulary.spaces;
}
export async function forgetVocabularySpaces(pageIds: readonly string[]) {
  for (const row of await all<{ page_id: string; settings: string }>(
    `SELECT page_id,settings FROM databases WHERE page_id IN ${sql.jsonValues()} AND settings LIKE '%"vocabulary"%'`,
    JSON.stringify(pageIds),
  )) {
    const parsed = settingsSchema.safeParse(JSON.parse(row.settings || "{}"));
    if (!parsed.success || !parsed.data.vocabulary?.spaces) continue;
    moveVocabularySpaces(parsed.data.vocabulary);
    await run("UPDATE databases SET settings=?,version=version+1 WHERE page_id=?", JSON.stringify(parsed.data), row.page_id);
  }
}
