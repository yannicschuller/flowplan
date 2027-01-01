import { isEmptyValue } from "./empty-value";
import type { Field } from "./types";

// The properties a board or gallery card (or a list item) shows: the view's
// visible properties in their order, without the title, the ones shown
// elsewhere on the card (its footer date, the board's group) and those
// without a value. Empty properties take no slot (issue #130); cards show
// every remaining property. An unticked checkbox is a value on a card
// (#1823), but takes no slot in a list's line (`unticked: false`).
export function cardFields(
  visible: readonly Field[],
  cells: Record<string, unknown>,
  skip: readonly (string | undefined)[] = [],
  { unticked = true }: { unticked?: boolean } = {},
): Field[] {
  const skipped = new Set(skip.filter(Boolean));
  return visible
    .filter((f) => !skipped.has(f.id) && ((f.type === "checkbox" && unticked) || !isEmptyValue(cells[f.id], f.type)));
}

// A list's line keeps the view's order (#2074): the properties placed before
// the title stand before it, the others after it.
export function listFields(visible: readonly Field[], cells: Record<string, unknown>, title: string | undefined): { before: Field[]; after: Field[] } {
  const at = visible.findIndex((f) => f.id === title);
  const shown = (fields: readonly Field[]) => cardFields(fields, cells, [title], { unticked: false });
  return { before: shown(visible.slice(0, Math.max(at, 0))), after: shown(visible.slice(Math.max(at, 0))) };
}

// The lines of a board or gallery card below its title (#1014): the same
// kinds in the same order on every card, each kind on a line of its own –
// related records (the project), then people, then dates, then everything
// else – so the eye finds each at the same place. Kinds without a value
// take no line.
export type CardRowKind = "relation" | "people" | "date" | "other";
const PEOPLE: readonly Field["type"][] = ["person", "created_by", "updated_by"];
const DATES: readonly Field["type"][] = ["date", "created_at", "updated_at"];
export function cardRowKind(type: Field["type"]): CardRowKind {
  if (type === "relation") return "relation";
  if (PEOPLE.includes(type)) return "people";
  if (DATES.includes(type)) return "date";
  return "other";
}
const ORDER: readonly CardRowKind[] = ["relation", "people", "date", "other"];
export function cardRows(fields: readonly Field[]): { kind: CardRowKind; fields: Field[] }[] {
  return ORDER.map((kind) => ({ kind, fields: fields.filter((f) => cardRowKind(f.type) === kind) })).filter((row) => row.fields.length > 0);
}
