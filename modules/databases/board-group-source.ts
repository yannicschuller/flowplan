// A board with nothing to group by (#933): no grouping property picked and
// no select property for "Automatisch" to take, so all records sit in one
// "Ohne Gruppe" column. "Gruppe hinzufügen" there creates a select property
// with the typed name as its first option, and the view is grouped by it:
// the option becomes a column, the records stay in "Ohne Gruppe".
import type { Field, View } from "@/modules/shared/types";

// The new property's name in both languages ("Status"); taken already, the
// first free "Status 2", "Status 3" …
export const GROUP_SOURCE_NAME = "Status";

export function freeFieldName(fields: Field[], base = GROUP_SOURCE_NAME) {
  const taken = new Set(fields.map((f) => f.name.trim().toLocaleLowerCase("de")));
  if (!taken.has(base.toLocaleLowerCase("de"))) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!taken.has(name.toLocaleLowerCase("de"))) return name;
  }
}

// The schema to send with database.update: the fields with the new select
// property at the end, the views with this board grouped by it. A board
// that hides empty groups would hide the new, empty column: it shows them.
export function addGroupSource(
  database: { fields: Field[]; views: View[] },
  viewId: string,
  option: string,
  id: string,
) {
  const field: Field = { id, name: freeFieldName(database.fields), type: "select", options: [option.trim()] };
  const views = database.views.map((v) =>
    v.id === viewId
      ? {
          ...v,
          groupBy: id,
          ...(!!v.groupSettings && {
            groupSettings: { ...v.groupSettings, hidden: [], ...(!!v.groupSettings.hideEmpty && { hideEmpty: false }) },
          }),
        }
      : v,
  );
  return { field, fields: [...database.fields, field], views };
}
