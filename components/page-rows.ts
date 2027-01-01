// The records of an open database as the app loads them (lib/row-delta.ts):
// the page's request asks for slim records (`?rows=window`), and once it
// has them only for what changed since its cursor (`rowsSince`). Here the
// slim records get back what the server left out, and a delta is merged
// into the records the tab has.
//
// Above the threshold (`rowsPaged`) the answer has no records: the view
// loads windows of them (components/row-window.ts) and keeps them in the
// page's data; a refresh keeps those until the view loads them anew.
//
// A document's text the same way (lib/text-since.ts): the request names the
// one the tab has (`textSince`), and an answer without it gets it back. The
// document open in the editor does without it even when it changed
// (components/page-text.ts).
import { textParam, withPageText } from "./page-text";
import type { DocumentPreview } from "@/lib/document-preview";
import type { Row, View } from "@/lib/types";

// What a slim record leaves out when empty (lib/row-delta.ts SLIM_TEXTS).
const TEXTS = ["content", "icon", "cover", "recurrence", "repeat"] as const;
// documentPreview("") – shared, never changed by the views.
const EMPTY_PREVIEW: DocumentPreview = Object.freeze({ html: "<p></p>", text: "", hasContent: false }) as DocumentPreview;

export type RowsDelta = { changed: Record<string, unknown>[]; removed: string[] };
// What the view of a large database loaded (components/row-window.ts).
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
  cursor: string;
  // What the window was loaded for (components/row-window.ts windowSpec())
  // and the database's version then.
  spec?: string;
  version?: number;
};
// What the server reads from the view for a window (lib/row-window.ts,
// lib/database-query.ts) besides its id: a window loaded for other filters,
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
// What the person may see (the cursor's print, lib/row-delta.ts).
export const printOf = (cursor: string | undefined) => (cursor || "").split(".")[1] || "";

type AppRows = {
  page: { id: string; kind?: string };
  role?: string;
  rows?: Row[];
  rowsCursor?: string;
  rowsDelta?: RowsDelta;
  rowsPaged?: { total: number };
  rowsWindow?: RowWindowInfo;
  // The records of related databases, and the state they are of.
  related?: Record<string, Row[]>;
  relatedTags?: Record<string, string>;
  // A document's text and its editor state, and the tag of both.
  html?: string;
  state?: string | null;
  textTag?: string;
  // Of the open document: without its text, whose editor has it.
  generation?: string;
  textLeftOut?: true;
};

// A slim record whole again (a full one stays as it is).
export function expandRow(raw: Record<string, unknown>, pageId: string, role: string | undefined): Row {
  const row = raw as Row & Record<string, unknown>;
  if (row.page_id === undefined) row.page_id = pageId;
  for (const key of TEXTS) if (row[key] === undefined) row[key] = "";
  if (row.number === undefined) row.number = null;
  if (row.access === undefined) row.access = "inherit";
  if (row.role === undefined && role) row.role = role as Row["role"];
  if (row.preview === undefined) row.preview = EMPTY_PREVIEW;
  if (row.updated_at === undefined) row.updated_at = row.created_at;
  if (row.updated_by === undefined) row.updated_by = row.created_by;
  return row;
}
export const expandRows = (rows: readonly Record<string, unknown>[], pageId: string, role: string | undefined) => rows.map((r) => expandRow(r, pageId, role));

// The order of the server (`ORDER BY position`, the index's id after it).
const byPosition = (a: Row, b: Row) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// The delta merged into the records the tab has: removed ones go, changed
// ones replace theirs, new ones join – in the server's order. Records not
// named keep their object (the views' memos stay valid).
export function mergeDelta(rows: readonly Row[], delta: RowsDelta, pageId: string, role: string | undefined): Row[] {
  if (!delta.changed.length && !delta.removed.length) return rows as Row[];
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

// The related databases whose records the tab has, at most (the address of
// the request stays short).
const TAGS_MAX = 100;

// With an offline copy on this device a document always comes whole: the
// service worker keeps the answer it sees, and a page that was only renamed
// or commented would open offline as it was before (the same reason as in
// components/bootstrap-request.ts).
let offlineCopy = false;
export const setOfflineCopy = (on: boolean) => void (offlineCopy = on);

// The request for a page: the app's records, and only what changed when
// the tab has this database's records with a cursor (not in windows); of
// related databases only those whose records are not as the tab has them.
// `rows`: "slim" for a view that cannot load windows.
export function pageRequest(pageId: string, previous: AppRows | null | undefined, rows: "window" | "slim" = "window") {
  const same = previous && previous.page.id === pageId && previous.rowsCursor ? previous : null;
  const since = same && !same.rowsPaged ? same.rowsCursor : null;
  const tags = Object.entries(same?.relatedTags || {}).flatMap(([id, tag]) => (same!.related?.[id] ? [tag] : []));
  const text = !offlineCopy && previous?.page.id === pageId && previous.textTag && typeof previous.html === "string" ? previous.textTag : null;
  return `/api/pages/${pageId}?rows=${rows}${text ? `&textSince=${text}` : ""}${since ? `&rowsSince=${encodeURIComponent(since)}` : ""}${tags.length ? `&relatedSince=${tags.slice(0, TAGS_MAX).join(",")}` : ""}`;
}

// The refresh of the open page: an open document comes without its text
// (components/page-text.ts).
export const refreshRequest = (pageId: string, open: AppRows | null | undefined) => pageRequest(pageId, open) + textParam(pageId, open);

// The related records the answer left out because the tab has them. They
// stay the same objects (and, when nothing is new, all together), so the
// views' memos stay valid.
function withRelated<T extends AppRows>(answer: T, previous: AppRows | null | undefined): T {
  const left = Object.keys(answer.relatedTags || {}).filter((id) => !answer.related?.[id]);
  if (!left.length) return answer;
  const have = previous?.page.id === answer.page.id ? previous : null;
  const related = { ...answer.related },
    relatedTags = { ...answer.relatedTags };
  for (const id of left) {
    const kept = have?.related?.[id],
      tag = have?.relatedTags?.[id];
    // With the tag of the records kept; without them the next request asks.
    if (kept && tag) [related[id], relatedTags[id]] = [kept, tag];
    else delete relatedTags[id];
  }
  const ids = Object.keys(related);
  const unchanged = !!have?.related && ids.length === Object.keys(have.related).length && ids.every((id) => related[id] === have.related![id] || (!related[id].length && have.related![id]?.length === 0));
  return { ...answer, related: unchanged ? have!.related : related, relatedTags };
}

// An answer without the text, because the tab has it: whole again. The same
// answer (an unchanged one, 304) gives the same object, so nothing renders
// again. `previous` has another text by now, or shows another page: the
// answer is about a state the tab no longer has – what it has stays, and the
// next request asks with its tag.
const whole = new WeakMap<object, object>();
function withText<T extends AppRows>(answer: T, previous: AppRows | null | undefined): T {
  if (!answer.textTag || answer.html !== undefined) return answer;
  const done = whole.get(answer);
  if (done) return done as T;
  if (previous?.page.id !== answer.page.id || previous.textTag !== answer.textTag) return (previous ?? null) as T;
  const next = { ...answer, html: previous.html, state: previous.state };
  whole.set(answer, next);
  return next;
}

// The page's answer as the views use it: records whole, a delta merged
// into the records the tab had, windows kept until the view loads anew.
// An answer of the API's shape (no cursor) stays as it is; a document that
// came without its text keeps the one it had.
export function withPageRows<T extends AppRows>(answer: T, previous: AppRows | null | undefined): T {
  if (!answer || typeof answer !== "object") return answer;
  if (!answer.rowsCursor) return answer.textLeftOut ? withPageText(answer, previous) : withText(answer, previous);
  answer = withRelated(answer, previous);
  const pageId = answer.page.id;
  const same = !!previous && previous.page.id === pageId;
  if (answer.rowsPaged) {
    // The view's window stays while its records are current; the view sees
    // the new cursor and loads it anew (components/row-window.ts).
    const kept = same && previous!.rowsPaged && previous!.rowsWindow ? { rows: previous!.rows || [], rowsWindow: previous!.rowsWindow } : { rows: [] };
    return { ...answer, ...kept };
  }
  if (answer.rowsDelta) {
    const { rowsDelta, ...rest } = answer;
    // Without the records the delta belongs to (another page meanwhile):
    // nothing to merge into – the next refresh loads them all.
    if (!same || !previous!.rows) return { ...rest, rows: [], rowsCursor: undefined } as unknown as T;
    return { ...rest, rows: mergeDelta(previous!.rows, rowsDelta, pageId, answer.role) } as unknown as T;
  }
  return { ...answer, rows: expandRows((answer.rows || []) as unknown as Record<string, unknown>[], pageId, answer.role) };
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
