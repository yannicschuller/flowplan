import { z } from "zod";

// Folded due groups in My tasks (#961): a click on a group's header
// (Überfällig, Heute, Nächste 7 Tage, Später, Ohne Datum, Erledigt) folds
// its rows away and unfolds them again; the header with its count stays.
// Stored per person on the server, for every workspace and device
// (users.my_tasks_folded: a JSON list of the folded groups' keys, NULL =
// none folded), delivered with the bootstrap as `myTasksFolded` and changed
// with the command `tasks.folded`. The board's columns are not folded.
//
// Pure: the group keys (modules/tasks/due-groups.ts names them – German keys, shown
// in the reader's language) and what a stored value means.
export const FOLDABLE_GROUPS = ["Überfällig", "Heute", "Nächste 7 Tage", "Später", "Ohne Datum", "Erledigt"] as const;
export type FoldableGroup = (typeof FOLDABLE_GROUPS)[number];
export const foldedGroupsSchema = z.array(z.enum(FOLDABLE_GROUPS)).max(FOLDABLE_GROUPS.length);

export const isFoldableGroup = (name: string): name is FoldableGroup => FOLDABLE_GROUPS.some((entry) => entry === name);

// What a stored value (a JSON text, or a list) means: the known groups in
// their fixed order, each once; anything else counts as none folded.
export function foldedGroupsOf(value: z.JSONType | undefined): FoldableGroup[] {
  let list: unknown = value;
  const text = z.string().safeParse(value);
  if (text.success) {
    try {
      list = JSON.parse(text.data);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return FOLDABLE_GROUPS.filter((name) => list.includes(name));
}

// The list after folding (`folded` true) or unfolding one group.
export function withGroupFolded(current: readonly string[], name: FoldableGroup, folded: boolean): FoldableGroup[] {
  const rest = foldedGroupsOf(current.filter((g) => g !== name));
  return folded ? foldedGroupsOf([...rest, name]) : rest;
}

// #1115: the groups the list shows folded. Without a search, the stored
// folds. While searching (`searchFolded` not null), every group with hits
// is open – the stored folds rest untouched and are back once the search is
// cleared; `searchFolded` are the groups folded by hand during this search,
// forgotten with it.
export function shownFolded(stored: readonly FoldableGroup[], searchFolded: readonly FoldableGroup[] | null): readonly FoldableGroup[] {
  return searchFolded ?? stored;
}
