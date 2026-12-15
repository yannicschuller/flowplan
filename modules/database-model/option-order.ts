// Sorting by a select or multi-select property follows the order of its
// options (#1105) – the order of the property editor, in which the board
// shows its columns – not the options' names:
//
// - select: by the option's position in `field.options`; descending is
//   that order reversed.
// - multi-select: by the chosen options' positions, best first
//   (lexicographic over the sorted positions: "A, C" before "B", "A"
//   before "A, B"). Tag-backed properties (modules/databases/tag-fields.ts) the same:
//   their options are the workspace's tags in their order.
// - A value that is no option (any more): after every known one, whatever
//   the direction, alphabetical among themselves (in the sort's direction).
// - Empty values stay last (#551) – the caller sees to that.
// - A property without options keeps sorting by the text.
// - A sort with `by: "name"` (modules/database-model/sort-by.ts: the sorts from before #1105,
//   or switched in the sort menu) sorts by the names instead.
// Board columns, groups ("Property order") and the chart's label order are
// not touched: columns and groups already follow the options' order, the
// chart's "Label ascending" stays alphabetical.
//
// Client-safe (no server imports).
import { cellText } from "@/modules/shared/cell-text";
import type { Field, Row } from "@/modules/shared/types";
import { z } from "zod";

// One collator, as modules/database-model/database.ts uses.
const collator = new Intl.Collator("de", { numeric: true });

export const sortsByOptionOrder = (field: Pick<Field, "type" | "options"> | undefined): boolean =>
  !!field && (field.type === "select" || field.type === "multiselect") && !!field.options?.length;

// A value's sort key: the positions of its known options (ascending), then
// the texts of the unknown ones (collated). `tier` 1: not one known option.
export type OptionKey = { tier: 0 | 1; known: number[]; unknown: string[] };

export function optionPositions(field: Pick<Field, "options">): Map<string, number> {
  const positions = new Map<string, number>();
  (field.options || []).forEach((o, i) => {
    if (!positions.has(o)) positions.set(o, i);
  });
  return positions;
}

export function optionKey(positions: Map<string, number>, value: Row["cells"][string]): OptionKey {
  const items = Array.isArray(value) ? value : [value];
  const known: number[] = [],
    unknown: string[] = [];
  for (const item of items) {
    if (item === null || item === undefined || item === "") continue;
    const text = z.string().safeParse(item).data ?? cellText(item);
    const at = positions.get(text);
    if (at !== undefined) known.push(at);
    else unknown.push(text);
  }
  known.sort((a, b) => a - b);
  unknown.sort(collator.compare);
  return { tier: known.length ? 0 : 1, known, unknown };
}

// The order of two keys of the same tier, ascending: element by element,
// a known option before an unknown one, then the shorter list first.
export function compareOptionKeys(a: OptionKey, b: OptionKey): number {
  const n = Math.min(a.known.length, b.known.length);
  for (let i = 0; i < n; i++) if (a.known[i] !== b.known[i]) return a.known[i] - b.known[i];
  if (a.known.length !== b.known.length) {
    // The one with more known options has a known one where the other has
    // an unknown one or nothing: an unknown one comes after, nothing before.
    const longer = a.known.length > b.known.length ? -1 : 1;
    const other = a.known.length > b.known.length ? b : a;
    return other.unknown.length ? longer : -longer;
  }
  const m = Math.min(a.unknown.length, b.unknown.length);
  for (let i = 0; i < m; i++) {
    const c = collator.compare(a.unknown[i], b.unknown[i]);
    if (c) return c;
  }
  return a.unknown.length - b.unknown.length;
}

// Two values (neither empty) of `field`, as a sort in `direction` orders
// them; values that are no option come after the known ones either way.
export function compareOptionValues(
  field: Pick<Field, "options">,
  a: Row["cells"][string],
  b: Row["cells"][string],
  direction: "asc" | "desc" = "asc",
  positions = optionPositions(field),
): number {
  const ka = optionKey(positions, a),
    kb = optionKey(positions, b);
  if (ka.tier !== kb.tier) return ka.tier - kb.tier;
  const n = compareOptionKeys(ka, kb);
  return direction === "asc" ? n : -n;
}

// The options with the one at `from` moved to `to` (an index of the
// result); null when nothing moves. For the property editor (#1105):
// dragging an option or Alt + arrow key.
export function moveOption(options: readonly string[], from: number, to: number): string[] | null {
  if (from < 0 || from >= options.length) return null;
  const target = Math.max(0, Math.min(options.length - 1, to));
  if (target === from) return null;
  const next = options.filter((_, i) => i !== from);
  next.splice(target, 0, options[from]);
  return next;
}

// Where a drop before or after the option at `over` puts the option at
// `from` (an index of the result of moveOption).
export function dropIndex(from: number, over: number, place: "before" | "after"): number {
  const at = over + (place === "after" ? 1 : 0);
  return at > from ? at - 1 : at;
}
