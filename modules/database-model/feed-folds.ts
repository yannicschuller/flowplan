import { z } from "zod";
import { isCellText } from "./empty-value";

// Folded records in a database's feed view (#981): a folded record shows
// its title and properties, not its content. "Alle einklappen / Alle
// ausklappen" folds or opens every record of the view – also the ones added
// later; a record's own toggle departs from that. Stored per person and
// database on the server (page_view_prefs.feed_folds of the database), for
// all devices: per view `all` (true: folded unless listed) and `rows` (the
// records that differ from `all`). Delivered with the database's page data
// as `feedFolds` and changed with the command `database.feedFolds`.
//
// Pure: what a stored value means and how a change makes the next one.

// Bounds, so the stored value stays small: views per database, records per
// view (the oldest change goes first) and the length of an id.
export const FEED_FOLD_LIMITS = { views: 50, rows: 500, id: 100 } as const;

export type FeedViewFolds = { all: boolean; rows: string[] };
export type FeedFolds = Record<string, FeedViewFolds>;

const id = z.string().min(1).max(FEED_FOLD_LIMITS.id);
export const feedViewFoldsSchema = z.object({ all: z.boolean(), rows: z.array(id).max(FEED_FOLD_LIMITS.rows) });

const OPEN: FeedViewFolds = { all: false, rows: [] };

// One view's state from anything stored: unknown parts count as open.
export function feedViewFoldsOf(value: z.util.JSONType | undefined): FeedViewFolds {
  if (!z.util.isObject(value) && !Array.isArray(value)) return OPEN;
  const all = "all" in value && value.all;
  const rows = "rows" in value ? value.rows : undefined;
  const ids = Array.isArray(rows) ? [...new Set(rows.filter((r): r is string => id.safeParse(r).success))] : [];
  return { all: all === true, rows: ids.slice(-FEED_FOLD_LIMITS.rows) };
}

// What a stored value (a JSON text, or an object) means; views that fold
// nothing are left out.
export function feedFoldsOf(value: z.util.JSONType | undefined) {
  const out: FeedFolds = {};
  let data = value;
  if (isCellText(value)) {
    try {
      data = JSON.parse(value);
    } catch {
      return out;
    }
  }
  if (!z.util.isObject(data)) return out;
  for (const [viewId, folds] of Object.entries(data).slice(-FEED_FOLD_LIMITS.views)) {
    if (!viewId || viewId.length > FEED_FOLD_LIMITS.id) continue;
    const view = feedViewFoldsOf(folds);
    if (!isOpen(view)) out[viewId] = view;
  }
  return out;
}

const isOpen = (view: FeedViewFolds) => !view.all && view.rows.length === 0;

// Whether a record of the view is folded.
export function isFeedRowFolded(view: FeedViewFolds | undefined, rowId: string): boolean {
  const state = view ?? OPEN;
  return state.all !== state.rows.includes(rowId);
}

// The view's state after folding (`folded` true) or opening one record.
export function withFeedRowFolded(view: FeedViewFolds | undefined, rowId: string, folded: boolean): FeedViewFolds {
  const state = feedViewFoldsOf(view);
  const rows = state.rows.filter((r) => r !== rowId);
  // Listed when it differs from the view's "all"; newest last.
  if (folded !== state.all) rows.push(rowId);
  return { all: state.all, rows: rows.slice(-FEED_FOLD_LIMITS.rows) };
}

// "Alle einklappen" (true) or "Alle ausklappen" (false): every record,
// also those added later; the records' own choices are forgotten.
export function withFeedAllFolded(folded: boolean): FeedViewFolds {
  return { all: folded, rows: [] };
}

// The database's value with one view's state replaced (a view that folds
// nothing is dropped; the view changed last is kept longest).
export function withFeedViewFolds(folds: z.util.JSONType | undefined, viewId: string, view: FeedViewFolds): FeedFolds {
  const rest = Object.entries(feedFoldsOf(folds)).filter(([key]) => key !== viewId);
  const next = feedViewFoldsOf(view);
  if (!isOpen(next)) rest.push([viewId, next]);
  return Object.fromEntries(rest.slice(-FEED_FOLD_LIMITS.views));
}
