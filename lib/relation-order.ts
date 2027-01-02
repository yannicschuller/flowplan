// The records of a relation in the order set on it (#2137,
// lib/relation-sort.ts). Client-safe.
import { queryRows, type QueryLabels } from "./database";
import { usableSort } from "./relation-sort";
import type { Field, Row, View } from "./types";

export type RelationOrder = {
  // The linked database's records as the picker lists them.
  rows: Row[];
  // The linked records of a cell; those not available come last.
  ids: (linked: readonly string[]) => string[];
};

// The order of a relation with the setting; undefined without one. Sorted as
// a view of the linked database sorts: options in their own order, people
// and linked records by name, records without a value last.
export function relationOrder(
  field: Pick<Field, "type" | "relationPage" | "pickerSort">,
  related: Record<string, Row[]>,
  schemas: Record<string, Field[]>,
  labels: QueryLabels = {},
): RelationOrder | undefined {
  const target = field.type === "relation" ? field.relationPage : undefined;
  const fields = target ? schemas[target] : undefined;
  const sort = usableSort(field.pickerSort, fields);
  if (!target || !fields || !sort || !related[target]) return undefined;
  const view = { id: "", name: "", type: "table", filters: [], sorts: [sort] } as View;
  const rows = queryRows(related[target], fields, view, "", related, schemas, new Date(), labels);
  const place = new Map(rows.map((r, i) => [r.id, i]));
  const at = (id: string) => place.get(id) ?? rows.length;
  return { rows, ids: (linked) => [...linked].sort((a, b) => at(a) - at(b)) };
}
