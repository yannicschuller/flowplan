// The records of an open database as the app loads them (modules/databases/row-delta.ts):
// the page's request asks for slim records (`?rows=window`), and once it
// has them only for what changed since its cursor (`rowsSince`). Here the
// slim records get back what the server left out, and a delta is merged
// into the records the tab has.
//
// Above the threshold (`rowsPaged`) the answer has no records: the view
// loads windows of them (modules/databases/ui/row-window.ts) and keeps them in the
// page's data; a refresh keeps those until the view loads them anew.
import { util } from "zod";
import type { DocumentPreview } from "@/modules/document-model/document-preview";
import type { Row, View } from "@/modules/shared/types";

// What a slim record leaves out when empty (modules/databases/row-delta.ts SLIM_TEXTS).
const TEXTS = ["content", "icon", "cover", "recurrence", "repeat"] as const;
// documentPreview("") – shared, never changed by the views.
const EMPTY_PREVIEW: DocumentPreview = Object.freeze({ html: "<p></p>", text: "", hasContent: false });

export type RowsDelta = { changed: Partial<Row>[]; removed: string[] };
// What the view of a large database loaded (modules/databases/ui/row-window.ts).
export type RowWindowInfo = {
  viewId: string;
  query: string;
  // The one column searched (#1171); "" or missing: every column.
  searchIn?: string;
  // Every record of the database, not a window (a view that needs them all).
  all: boolean;
  // A table in pages (#1173): where the page starts and its size; unset,
  // a window from the top that grows while scrolling.
  offset?: number;
  size?: number;
  total: number;
  summaries?: Row["cells"];
  cursor: string;
  // What the window was loaded for (modules/databases/ui/row-window.ts windowSpec())
  // and the database's version then.
  spec?: string;
  version?: number;
};
// What the server reads from the view for a window (modules/api/row-window.ts,
// modules/databases/database-query.ts) besides its id: a window loaded for other filters,
// sorts, manual order or footer calculations is not the view's.
export function windowSpec(view: Pick<View, "type" | "filters" | "filterGroup" | "sorts" | "rowOrder" | "calculations">) {
  const text = JSON.stringify([view.type, view.filters || [], view.filterGroup ?? null, view.sorts || [], view.rowOrder ?? null, view.calculations ?? null]);
  // A short print (a manual order can name every record).
  let a = 0x811c9dc5,
    b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `${text.length.toString(36)}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}
// `offset`/`size`: the page of a table in pages (#1173), unset for a window.
export type WindowWant = { viewId: string; query: string; searchIn: string; all: boolean; spec: string; version: number; offset?: number; size?: number };
// Whether the loaded records are of the view as it is (`sameView`: its
// filters, sorts and search, in the same column), exactly what it asks for (`current`: the
// same page too), shown meanwhile (`usable`: another page of the same view
// stays until the new one arrives) and up to date (`fresh`: nothing to load
// anew) – for the records' cursor and the database's version now.
export function windowState(info: RowWindowInfo | undefined, want: WindowWant, cursor: string | undefined) {
  const sameView = !!info && info.viewId === want.viewId && info.query === want.query && (info.searchIn || "") === want.searchIn && info.all === want.all && (info.spec ?? "") === want.spec;
  const current = sameView && info!.offset === want.offset && info!.size === want.size;
  const usable = current || (sameView && want.offset !== undefined);
  const fresh = current && printOf(info!.cursor) === printOf(cursor) && seqOf(info!.cursor) >= seqOf(cursor) && (info!.version ?? 0) >= want.version;
  return { sameView, current, usable, fresh };
}
const seqOf = (cursor: string | undefined) => Number(/^(\d+)\./.exec(cursor || "")?.[1] ?? -1);
// What the person may see (the cursor's print, modules/databases/row-delta.ts).
const printOf = (cursor: string | undefined) => (cursor || "").split(".")[1] || "";

type AppRows = {
  page: { id: string };
  role?: string;
  rows?: Row[];
  rowsCursor?: string;
  rowsDelta?: RowsDelta;
  rowsPaged?: { total: number };
  rowsWindow?: RowWindowInfo;
};

// A slim record whole again (a full one stays as it is).
export function expandRow(row: Partial<Row>, pageId: string, role: string | undefined): Row;
export function expandRow(row: Omit<Partial<Row>, "role"> & { role?: string }, pageId: string, role: string | undefined) {
  if (row.page_id === undefined) row.page_id = pageId;
  for (const key of TEXTS) if (row[key] === undefined) row[key] = "";
  if (row.number === undefined) row.number = null;
  if (row.access === undefined) row.access = "inherit";
  if (row.role === undefined && role) row.role = role;
  if (row.preview === undefined) row.preview = EMPTY_PREVIEW;
  if (row.updated_at === undefined) row.updated_at = row.created_at;
  if (row.updated_by === undefined) row.updated_by = row.created_by;
  return row;
}
export const expandRows = (rows: readonly Partial<Row>[], pageId: string, role: string | undefined) => rows.map((r) => expandRow(r, pageId, role));

// The order of the server (`ORDER BY position`, the index's id after it).
const byPosition = (a: Row, b: Row) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// The delta merged into the records the tab has: removed ones go, changed
// ones replace theirs, new ones join – in the server's order. Records not
// named keep their object (the views' memos stay valid).
export function mergeDelta(rows: Row[], delta: RowsDelta, pageId: string, role: string | undefined): Row[];
export function mergeDelta(rows: readonly Row[], delta: RowsDelta, pageId: string, role: string | undefined): readonly Row[];
export function mergeDelta(rows: readonly Row[], delta: RowsDelta, pageId: string, role: string | undefined) {
  if (!delta.changed.length && !delta.removed.length) return rows;
  const gone = new Set(delta.removed);
  const changed = new Map(delta.changed.map((r) => [String(r.id), expandRow(r, pageId, role)]));
  const out: Row[] = [];
  let ordered = true;
  for (const r of rows) {
    if (gone.has(r.id)) continue;
    const next = changed.get(r.id);
    if (next) {
      changed.delete(r.id);
      if (next.position !== r.position) ordered = false;
      out.push(next);
    } else out.push(r);
  }
  if (changed.size) ordered = false;
  out.push(...changed.values());
  return ordered ? out : out.sort(byPosition);
}

// The request for a page: the app's records, and only what changed when
// the tab has this database's records with a cursor (not in windows).
export function pageRequest(pageId: string, previous: AppRows | null | undefined) {
  const since = previous && previous.page.id === pageId && previous.rowsCursor && !previous.rowsPaged ? previous.rowsCursor : null;
  return `/api/pages/${pageId}?rows=window${since ? `&rowsSince=${encodeURIComponent(since)}` : ""}`;
}

// The page's answer as the views use it: records whole, a delta merged
// into the records the tab had, windows kept until the view loads anew.
// An answer of the API's shape (no cursor) stays as it is.
export function withPageRows<T extends AppRows>(answer: T, previous: AppRows | null | undefined): T {
  if (!answer || (!util.isObject(answer) && !Array.isArray(answer)) || !answer.rowsCursor) return answer;
  const pageId = answer.page.id;
  const same = !!previous && previous.page.id === pageId;
  if (answer.rowsPaged) {
    // The view's window stays while its records are current; the view sees
    // the new cursor and loads it anew (modules/databases/ui/row-window.ts).
    const kept = same && previous!.rowsPaged && previous!.rowsWindow ? { rows: previous!.rows || [], rowsWindow: previous!.rowsWindow } : { rows: [] };
    return { ...answer, ...kept };
  }
  if (answer.rowsDelta) {
    const rest = { ...answer };
    delete rest.rowsDelta;
    // Without the records the delta belongs to (another page meanwhile):
    // nothing to merge into – the next refresh loads them all.
    if (!same || !previous!.rows) return { ...rest, rows: [], rowsCursor: undefined };
    return { ...rest, rows: mergeDelta(previous!.rows, answer.rowsDelta, pageId, answer.role) };
  }
  return { ...answer, rows: expandRows(answer.rows || [], pageId, answer.role) };
}

// A change shown before the server answered (an optimistic layer), kept in
// a large database's window once the layer goes: the reload after the
// command keeps the window's records until the view loads them anew for the
// new cursor (withPageRows), so without it the old value would show for a
// moment in between. Only the records; the window loaded next replaces them
// with the server's.
export function keepInWindow<T extends AppRows>(data: T, apply: (data: T) => T): T {
  if (!data.rowsPaged || !data.rowsWindow) return data;
  let changed: T;
  try {
    changed = apply(data);
  } catch {
    return data;
  }
  return changed.rows === data.rows ? data : { ...data, rows: changed.rows };
}
