import { linkedTitle, type CellLabelContext } from "./cell-label";
import type { LinkedPages } from "./linked-pages";
import type { SubpageListPref } from "./page-layout-prefs";

// "Bei den Unterseiten zeigen" (#2013): a relation property can list its
// linked records below the sub-pages of its record or page, under the
// property's name. Display only: they stay records of their database, with
// their own permissions, and leave the list with the relation. Pure and
// client-safe; `related` holds what the reader may read, so a record that is
// not in it is neither listed nor counted.
type Relation = { id: string; name: string; type: string; relationPage?: string; parent?: boolean; showWithSubPages?: boolean };
type Target = { id: string; icon?: string; cells: Record<string, unknown> };
export type LinkedSubPageGroup = { id: string; name: string; pageId: string; records: { id: string; icon: string; title: string }[] };

// Kept only where it means something: a relation that is not the parent of subtasks.
export function cleanShowWithSubPages(fields: Relation[]) {
  for (const f of fields) if (f.type !== "relation" || f.parent || !f.showWithSubPages) delete f.showWithSubPages;
}

export function linkedSubPageGroups(
  properties: readonly Relation[],
  values: Record<string, unknown>,
  related: Record<string, readonly Target[]>,
  // "Unterseiten-Liste" (#1283) counts for them as for sub-pages.
  pref: SubpageListPref,
  linked: Pick<LinkedPages, "rows">,
  // What a title that is no text needs: the related databases' properties, the people.
  names: CellLabelContext = {},
): LinkedSubPageGroup[] {
  if (pref === "hide") return [];
  return properties.flatMap((f) => {
    const value = values[f.id];
    if (f.type !== "relation" || f.parent || !f.showWithSubPages || !f.relationPage || !Array.isArray(value)) return [];
    const pageId = f.relationPage;
    const records = [...new Set(value)].flatMap((id) => {
      const target = related[pageId]?.find((r) => r.id === id);
      if (!target || (pref === "unlinked" && linked.rows.has(target.id.toLowerCase()))) return [];
      return [{ id: target.id, icon: target.icon || "", title: linkedTitle(target, pageId, names) }];
    });
    return records.length ? [{ id: f.id, name: f.name, pageId, records }] : [];
  });
}

// Which groups the person folded, per list and group, on this device.
export const SUBPAGE_FOLDS_KEY = "flowplan.subpage-folds";
export const MAX_SUBPAGE_FOLDS = 200;
export function parseSubPageFolds(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw || "[]");
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === "string").slice(-MAX_SUBPAGE_FOLDS) : [];
  } catch {
    return [];
  }
}
export const withSubPageFold = (folds: readonly string[], key: string, folded: boolean) =>
  [...folds.filter((k) => k !== key), ...(folded ? [key] : [])].slice(-MAX_SUBPAGE_FOLDS);
