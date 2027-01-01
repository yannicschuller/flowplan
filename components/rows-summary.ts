// The calculation below a column or beside a group's name, worked out once
// for the same records (the list a view shows, components/database-view.tsx):
// the view is drawn again for many things that change none of them.
import { columnSummary } from "@/lib/database-summary";
import type { Field, Row } from "@/lib/types";

const known = new WeakMap<Row[], WeakMap<Field, Map<unknown, ReturnType<typeof columnSummary>>>>();
export function rowsSummary(field: Field, rows: Row[], choice: Parameters<typeof columnSummary>[2]) {
  let byField = known.get(rows);
  if (!byField) known.set(rows, (byField = new WeakMap()));
  let byChoice = byField.get(field);
  if (!byChoice) byField.set(field, (byChoice = new Map()));
  if (!byChoice.has(choice)) byChoice.set(choice, columnSummary(field, rows, choice));
  return byChoice.get(choice)!;
}
