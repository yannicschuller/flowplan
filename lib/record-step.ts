// Previous and next record of an open record (#1200): the arrows at the top
// of the record (side peek, dialog and full page, every view type) and
// Alt+↑ / Alt+↓ or K / J go to the record before or after it in the view's
// order – its sort, filter, grouping and search, as shown. And "Zurück zu
// …" when the record was opened from somewhere else (a page linking it, a
// mention, the search): the place before it in the tab's history.
import { singleKeyOff } from "./keymap";
import { parsePageLocation } from "./page-location";
import type { Step, Steps } from "./history-nav";

export type RecordPosition = { index: number; total: number; previous: string | null; next: string | null };
// Where the record was last seen in the order: a record that left it (edited
// out of the filter, moved to the end by the sort) keeps the neighbours of
// that place, so stepping on goes where the person expects.
export type LastPlace = { id: string; index: number };

export function recordPosition(ids: readonly string[], current: string, last: LastPlace | null = null): RecordPosition | null {
  const order = [...new Set(ids)];
  const index = order.indexOf(current);
  if (index >= 0) return { index, total: order.length, previous: order[index - 1] ?? null, next: order[index + 1] ?? null };
  if (!last || last.id !== current || !order.length) return null;
  // Gone from the order: what was before it is still before, what came
  // after it now sits at its place.
  const at = Math.min(last.index, order.length);
  return { index: at, total: order.length, previous: order[at - 1] ?? null, next: order[at] ?? null };
}

export type StepKey = { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; isComposing?: boolean };
// The step a key asks for: -1 the previous record, 1 the next one.
// Alt+↑ / Alt+↓, and K / J as in Gmail and the feeds (the caller makes sure
// the focus is not in a field or the editor).
export function recordStepOf(e: StepKey): -1 | 1 | null {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return null;
  if (e.altKey) return e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : null;
  if (singleKeyOff(e)) return null;
  const key = e.key.toLowerCase();
  return key === "k" ? -1 : key === "j" ? 1 : null;
}

// The place to go back to: the step before the open record when it is not
// this database (its view, or another of its records – closing and the
// arrows cover those). Only while the current place is this record.
export function cameFrom(steps: Pick<Steps, "current" | "back">, pageId: string, rowId: string): Step | null {
  const here = steps.current ? parsePageLocation(steps.current) : null;
  if (!here || here.pageId !== pageId || here.rowId !== rowId) return null;
  const before = steps.back[0];
  if (!before) return null;
  if (before.hash.startsWith("page=")) {
    const target = parsePageLocation(before.hash);
    if (!target || target.pageId === pageId) return null;
  }
  return before;
}
