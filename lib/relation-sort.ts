// "Reihenfolge" of a relation (#2137): the order of the linked database's
// records in the relation's picker and of the linked ones in its cells, by
// one property of that database (`Field.pickerSort`). Without it the picker
// shows the records as they were created and a cell as they were linked –
// which stays the stored order: only what is shown is sorted, so exports,
// the API and two-way relations are not affected.
//
// A property that is gone or hidden from the reader sorts nothing; the
// server leaves the setting out for them (lib/relation-default-filter-server.ts).
// What sorts is in lib/relation-order.ts. Client-safe.
import type { Field } from "./types";

export type PickerSort = { field: string; direction: "asc" | "desc" };

// Sprints are left out as in the picker's filter: their names belong to the
// linked database's settings. Buttons have no values.
export const relationSortFields = (fields: readonly Field[] | undefined): Field[] => (fields || []).filter((f) => f.type !== "sprint" && f.type !== "button");

export const usableSort = (sort: PickerSort | undefined, fields: readonly Field[] | undefined): PickerSort | undefined =>
  sort && relationSortFields(fields).some((f) => f.id === sort.field) ? sort : undefined;

// The property with this order; none: without the setting.
export function withPickerSort<F extends Pick<Field, "pickerSort">>(field: F, sort: PickerSort | undefined): F {
  const { pickerSort: _old, ...rest } = field;
  return (sort ? { ...rest, pickerSort: { field: sort.field, direction: sort.direction } } : rest) as F;
}
