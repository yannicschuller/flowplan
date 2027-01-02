"use client";
// The records of a large database in the view (#383, lib/row-window.ts):
// above the threshold the page's answer has none (`rowsPaged`), and the
// view loads them itself into the page's data –
//   - the table and list views (not grouped): a window of what the view
//     shows, filtered, sorted and searched on the server; scrolling loads
//     the next one; a table in pages (#1173) exactly its page. The number
//     of records, the footer's calculations, "select all" and the CSV
//     export come from the server, for every record of the view.
//   - every other view (board, calendar, timeline, gallery, chart, feed,
//     grouped tables and lists …): every record, slim, in parts, once; later
//     only what changed (the page's delta, lib/row-delta.ts) – also after
//     the table was shown in between.
// A change of the records (the page's cursor moves) loads what is shown
// anew, as many records as were loaded (up to REFRESH_MAX). So does a
// change of what the server reads from the view (#1169): its filters,
// sorts, manual order or footer (windowSpec() in page-rows.ts) start from the first window
// of the new result once the server has the view, and a newer version of
// the database (the view stored, perhaps changed by someone else) loads
// the window anew – the records the browser has are never filtered on
// their own.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./ui";
import { expandRows, mergeDelta, printOf, windowState, type RowsDelta, type RowWindowInfo, type WindowWant } from "./page-rows";
import type { Row } from "@/lib/types";

export const WINDOW_STEP = 200;
const WINDOW_MAX = 1000;
// Every record comes in parts of this many (lib/row-window.ts
// ALL_PART_MAX), so the view can say how far it is.
const ALL_PART = 10_000;
// How long every record is kept once the view shows a window again: back on
// the board, only what changed is loaded.
const KEEP_ALL_MS = 5 * 60_000;
const REFRESH_MAX = 5000;

type Answer = { total: number; offset: number; rows: Record<string, unknown>[]; cursor: string; next?: string };
export type RowsUpdate = (rows: Row[], info: RowWindowInfo | undefined) => { rows: Row[]; info: RowWindowInfo };

export function windowUrl(pageId: string, request: { view?: string; query?: string; searchIn?: string; offset?: number; limit?: number; all?: boolean; after?: string; ids?: boolean; row?: string; csv?: string[]; content?: boolean; summaries?: boolean }) {
  const params = new URLSearchParams();
  if (request.all) {
    params.set("all", "1");
    params.set("limit", String(request.limit || ALL_PART));
    if (request.after) params.set("after", request.after);
  }
  else if (request.row) params.set("row", request.row);
  else {
    if (request.view) params.set("view", request.view);
    if (request.query) params.set("q", request.query);
    // The column searched (#1171).
    if (request.query && request.searchIn) params.set("in", request.searchIn);
    if (request.ids) params.set("select", "ids");
    else if (request.summaries) params.set("summaries", "1");
    else if (request.csv) {
      params.set("format", "csv");
      params.set("columns", request.csv.join(","));
      // The records' content as a last column (#1096).
      if (request.content) params.set("content", "1");
    } else {
      params.set("offset", String(request.offset || 0));
      params.set("limit", String(request.limit || WINDOW_STEP));
    }
  }
  return `/api/pages/${pageId}/rows?${params}`;
}

export function useRowWindow({
  pageId,
  paged,
  cursor,
  role,
  viewId,
  query,
  searchIn = "",
  all,
  spec,
  version,
  settling,
  info,
  loaded,
  count = 0,
  rowId,
  onRows,
  page,
  footer = false,
}: {
  pageId: string;
  // The page's answer had no records (rowsPaged); without onRows the view
  // cannot keep any (a database shown elsewhere loads its records whole).
  paged: boolean;
  cursor: string | undefined;
  role: string | undefined;
  viewId: string;
  // The search, already waiting for a pause in typing (components/use-
  // applied-search.ts), and the one column it looks in (#1171).
  query: string;
  searchIn?: string;
  // The view needs every record.
  all: boolean;
  // windowSpec() of the view as shown, and the database's version.
  spec: string;
  version: number;
  // A change of the database is on its way to the server: a window for a
  // changed view waits for it (the server reads the stored view).
  settling: boolean;
  info: RowWindowInfo | undefined;
  loaded: number;
  // The database's records, as counted with the page.
  count?: number;
  // The open record: loaded on its own when it is not in the window.
  rowId: string | null;
  onRows?: (update: RowsUpdate) => void;
  // A table in pages (#1173): the page to load instead of a growing window.
  page?: { offset: number; size: number } | null;
  // A table: the footer's calculations over every record of the view,
  // asked for once its window is there (they take longer).
  footer?: boolean;
}) {
  const active = paged && !!onRows;
  const onePage = !all && page ? page : null;
  const want: WindowWant = {
    viewId: all ? "" : viewId,
    query: all ? "" : query,
    searchIn: all || !query ? "" : searchIn,
    all,
    spec: all ? "" : spec,
    version: all ? 0 : version,
    ...(onePage ? { offset: onePage.offset, size: onePage.size } : {}),
  };
  // Up to date: loaded for this view (and page) since the page's records
  // last changed; another page of the same view stays until it arrives.
  const { sameView, current, usable, fresh } = windowState(info, want, cursor);
  // Why the records of exactly this view did not come: nothing any more once
  // another search, filter or view is asked for, in the same drawing.
  const wanted = JSON.stringify(want);
  const [failure, setFailure] = useState<{ wanted: string; error: unknown } | null>(null);
  const failed = failure?.wanted === wanted ? failure.error : null;
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  // The same view with another search, filter or sort: what it showed (its
  // records, their number, the footer) stays until the new window is there
  // (components/kept-view.ts). When that fails, the failure shows.
  const stale = active && !all && !usable && failed === null && !!info && !info.all && info.viewId === viewId;
  const generation = useRef(0);
  // The load under way: one for an older search or state is given up, with
  // the further parts it would still ask for.
  const loading = useRef<AbortController | null>(null);
  // Every record as a board had them, while the same page shows a window.
  const everyone = useRef<{ rows: Row[]; info: RowWindowInfo; timer: ReturnType<typeof setTimeout> } | null>(null);
  const revived = useRef(false);
  const [part, setPart] = useState(0);
  // What was asked for last: never twice for the same state (the window's
  // cursor may run ahead of the page's).
  const asked = useRef("");
  const onRowsRef = useRef(onRows);
  onRowsRef.current = onRows;
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const infoRef = useRef(info);
  infoRef.current = info;
  const specRef = useRef(want.spec);
  specRef.current = want.spec;
  const staleRef = useRef(stale);
  staleRef.current = stale;
  // Nothing arrives after the view is gone (another page is open by then).
  useEffect(
    () => () => {
      generation.current++;
      loading.current?.abort();
      asked.current = "";
      clearTimeout(everyone.current?.timer);
      everyone.current = null;
    },
    [],
  );
  // Back on a view of every record, loaded before and seen by the same
  // rights: shown again at once; what changed since comes next.
  useLayoutEffect(() => {
    const kept = everyone.current;
    if (!active || !all || current || !kept) return;
    clearTimeout(kept.timer);
    everyone.current = null;
    if (printOf(kept.info.cursor) !== printOf(cursor)) return;
    // A window still on its way for the table is not wanted any more.
    generation.current++;
    loading.current?.abort();
    asked.current = "";
    setBusy(false);
    revived.current = true;
    onRowsRef.current?.((rows) => {
      // A record changed in the window since is newer there.
      const versions = new Map(kept.rows.map((r) => [r.id, r.version]));
      const changed = rows.filter((r) => r.version >= (versions.get(r.id) ?? 0));
      return { rows: mergeDelta(kept.rows, { changed, removed: [] }, pageId, role), info: kept.info };
    });
  }, [active, all, current, cursor, pageId, role]);
  useEffect(() => {
    // (The effect of the drawing before they were there.)
    const back = revived.current;
    revived.current = false;
    if (!active || (back && !current)) return;
    if (fresh) {
      // Back on records that are still there: what was being loaded for the
      // view left would only replace them.
      generation.current++;
      loading.current?.abort();
      asked.current = "";
      setBusy(false);
      setFailure(null);
      return;
    }
    // The view changed: loaded once the server has it (another page of
    // the same view need not wait).
    if (settling && !sameView) return;
    // Every record for the first time: a change meanwhile does not start it
    // over, it comes with the delta after.
    const key = `${want.all && !current ? printOf(cursor) : cursor}|${want.viewId}|${want.query}|${want.searchIn}|${want.all}|${want.spec}|${want.version}|${want.offset ?? ""}|${want.size ?? ""}`;
    if (asked.current === key) return;
    asked.current = key;
    const run = ++generation.current;
    loading.current?.abort();
    const { signal } = (loading.current = new AbortController());
    const before = infoRef.current;
    const again = current;
    setBusy(true);
    setFailure(null);
    setPart(0);
    (async (): Promise<RowsUpdate> => {
      if (want.all) {
        // Every record: after the first time only what changed.
        if (again && before) {
          const answer = await api<{ rows?: Record<string, unknown>[]; rowsDelta?: RowsDelta; rowsCursor: string; role?: string }>(
            `/api/pages/${pageId}?rows=slim&rowsSince=${encodeURIComponent(before.cursor)}`,
            undefined,
            {},
            signal,
          );
          return (rows) => ({
            rows: answer.rowsDelta ? mergeDelta(rows, answer.rowsDelta, pageId, answer.role || role) : expandRows(answer.rows || [], pageId, answer.role || role),
            info: { ...before, cursor: answer.rowsCursor },
          });
        }
        // By id: a record that moved between two parts came twice. The
        // first part's cursor: what changed since is loaded next.
        const found = new Map<unknown, Record<string, unknown>>();
        let head: Answer | null = null;
        for (let after: string | undefined; ; ) {
          const answer: Answer = await api<Answer>(windowUrl(pageId, { all: true, after }), undefined, {}, signal);
          head ??= answer;
          for (const row of answer.rows) found.set(row.id, row);
          after = answer.next;
          if (!after) break;
          if (run === generation.current) setPart(found.size);
        }
        return () => ({ rows: expandRows([...found.values()], pageId, role), info: { ...want, total: head.total, cursor: head.cursor } });
      }
      // A page: exactly its records (#1173).
      if (want.offset !== undefined) {
        const answer = await api<Answer>(windowUrl(pageId, { view: want.viewId, query: want.query, searchIn: want.searchIn, offset: want.offset, limit: want.size }), undefined, {}, signal);
        return () => ({ rows: expandRows(answer.rows, pageId, role), info: { ...want, total: answer.total, cursor: answer.cursor } });
      }
      // A window: as many records as were shown (a refresh), else the first.
      const keep = again ? Math.min(REFRESH_MAX, Math.max(WINDOW_STEP, loadedRef.current)) : WINDOW_STEP;
      const rows: Record<string, unknown>[] = [];
      let first: Answer | null = null;
      for (let offset = 0; offset < keep; offset += WINDOW_MAX) {
        const answer = await api<Answer>(windowUrl(pageId, { view: want.viewId, query: want.query, searchIn: want.searchIn, offset, limit: Math.min(WINDOW_MAX, keep - offset) }), undefined, {}, signal);
        first ??= answer;
        rows.push(...answer.rows);
        if (offset + answer.rows.length >= answer.total || answer.rows.length === 0) break;
      }
      const head = first!;
      return () => ({ rows: expandRows(rows, pageId, role), info: { ...want, total: head.total, cursor: head.cursor } });
    })()
      .then((update) => {
        if (run !== generation.current) return;
        onRowsRef.current?.((rows, info) => {
          if (info?.all && !want.all && everyone.current?.rows !== rows) keepEvery(rows, info);
          return update(rows, info);
        });
        setFailure(null);
      })
      .catch((error) => {
        if (run !== generation.current) return;
        asked.current = "";
        setFailure({ wanted, error });
      })
      .finally(() => {
        if (run === generation.current) setBusy(false);
      });
    // `want` is spelled out in the dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, fresh, cursor, pageId, want.viewId, want.query, want.searchIn, want.all, want.spec, want.version, want.offset, want.size, current, sameView, settling, role, attempt]);
  function keepEvery(rows: Row[], info: RowWindowInfo) {
    clearTimeout(everyone.current?.timer);
    const timer = setTimeout(() => (everyone.current = null), KEEP_ALL_MS);
    everyone.current = { rows, info, timer };
  }
  // The footer's calculations: after the window, again when the records
  // change (the last ones stay until the new ones are there); never those
  // of other filters, sorts or another search.
  const footerKey = `${want.viewId}|${want.query}|${want.searchIn}|${want.spec}|${want.version}`;
  const [footerState, setFooterState] = useState<{ key: string; summaries: Record<string, unknown> } | null>(null);
  const footerAsked = useRef("");
  const wantsFooter = active && !all && footer && usable;
  useEffect(() => {
    if (!wantsFooter) return;
    const key = `${cursor}|${footerKey}`;
    if (footerAsked.current === key) return;
    footerAsked.current = key;
    let live = true;
    api<{ summaries: Record<string, unknown> }>(windowUrl(pageId, { view: want.viewId, query: want.query, searchIn: want.searchIn, summaries: true }))
      .then((answer) => live && setFooterState({ key: footerKey, summaries: answer.summaries }))
      .catch(() => {
        if (live) footerAsked.current = "";
      });
    return () => {
      live = false;
      if (footerAsked.current === key) footerAsked.current = "";
    };
    // `want` is spelled out in footerKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsFooter, cursor, footerKey, pageId]);
  // The next window, appended (records already there are not repeated).
  // `until`: as many windows as it takes to have that many records (a long
  // table scrolled or jumped far ahead, #1417), up to WINDOW_MAX at a time,
  // each shown as it arrives.
  const more = useRef(false);
  const loadMore = useCallback(async (until = 0) => {
    const shown = infoRef.current;
    // Never more of a window loaded for other filters or sorts: the next one
    // is of the view's new result, from its start. A page never grows.
    if (!active || staleRef.current || !shown || shown.all || shown.offset !== undefined || more.current || loadedRef.current >= shown.total || (shown.spec ?? "") !== specRef.current) return;
    more.current = true;
    try {
      const want = Math.min(shown.total, Math.max(loadedRef.current + WINDOW_STEP, until));
      let before = -1;
      while (loadedRef.current < want && loadedRef.current !== before && (infoRef.current?.spec ?? "") === (shown.spec ?? "") && specRef.current === (shown.spec ?? "")) {
        const offset = loadedRef.current;
        const answer = await api<Answer>(windowUrl(pageId, { view: shown.viewId, query: shown.query, searchIn: shown.searchIn, offset, limit: Math.min(WINDOW_MAX, Math.max(WINDOW_STEP, want - offset)) }));
        // Loaded anew meanwhile (a change elsewhere): appended now, these
        // records would leave a hole; asked again from where it ends.
        if (loadedRef.current !== offset) continue;
        before = offset;
        onRowsRef.current?.((rows, info) => {
          if (!info || info.viewId !== shown.viewId || info.query !== shown.query || (info.searchIn || "") !== (shown.searchIn || "") || info.all || info.spec !== shown.spec) return { rows, info: info ?? shown };
          const known = new Set(rows.map((r) => r.id));
          return { rows: [...rows, ...expandRows(answer.rows.filter((r) => !known.has(String(r.id))), pageId, role)], info: { ...info, total: answer.total } };
        });
        if (!answer.rows.length || offset + answer.rows.length >= want) break;
        // The records drawn (and counted) before the next window.
        await new Promise((done) => setTimeout(done));
      }
    } catch {
      // The records there stay; scrolling on asks again.
    } finally {
      more.current = false;
    }
  }, [active, pageId, role]);
  // "Select all": the ids and versions of every record of the view.
  const selectAll = useCallback(async () => {
    const shown = infoRef.current;
    if (!shown) return [];
    return (await api<{ ids: { id: string; version: number }[] }>(windowUrl(pageId, { view: shown.viewId, query: shown.query, searchIn: shown.searchIn, ids: true }))).ids;
  }, [pageId]);
  const csvUrl = useCallback((columns: string[], content = false) => windowUrl(pageId, { view: viewId, query, searchIn, csv: columns, content }), [pageId, viewId, query, searchIn]);
  // The open record, when the window does not have it.
  const [extra, setExtra] = useState<Row | null>(null);
  useEffect(() => {
    if (!active || !rowId) {
      setExtra(null);
      return;
    }
    let live = true;
    api<Answer>(windowUrl(pageId, { row: rowId }))
      .then((answer) => live && setExtra(answer.rows[0] ? expandRows(answer.rows, pageId, role)[0] : null))
      .catch(() => live && setExtra(null));
    return () => {
      live = false;
    };
  }, [active, pageId, rowId, cursor, role]);
  return {
    active,
    // The view shows a window (not every record).
    window: active && !all,
    ready: !active || usable,
    // Shows what it showed before, until `ready`.
    stale,
    // Every record on the way, in parts: how many are there, of how many.
    progress: active && all && !usable && count ? { loaded: Math.min(part, count), total: count } : null,
    busy,
    // Why the view's records did not come (components/load-state.tsx).
    failed,
    retry: () => {
      asked.current = "";
      setFailure(null);
      setAttempt((n) => n + 1);
    },
    total: active && (usable || stale) ? info!.total : null,
    summaries: footerState && ((active && usable && !all && footerState.key === footerKey) || (stale && footerState.key.startsWith(`${info.viewId}|${info.query}|${info.searchIn || ""}|${info.spec ?? ""}|`))) ? footerState.summaries : undefined,
    loadMore,
    selectAll,
    csvUrl,
    extra: active && extra && extra.id === rowId ? extra : null,
  };
}
