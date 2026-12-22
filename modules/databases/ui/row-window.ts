"use client";
// The records of a large database in the view (#383, modules/api/row-window.ts):
// above the threshold the page's answer has none (`rowsPaged`), and the
// view loads them itself into the page's data –
//   - the table and list views (not grouped): a window of what the view
//     shows, filtered, sorted and searched on the server; scrolling loads
//     the next one; a table in pages (#1173) exactly its page. The number
//     of records, the footer's calculations, "select all" and the CSV
//     export come from the server, for every record of the view.
//   - every other view (board, calendar, timeline, gallery, chart, feed,
//     grouped tables and lists …): every record, slim, once; later only
//     what changed (the page's delta, modules/databases/row-delta.ts).
// A change of the records (the page's cursor moves) loads what is shown
// anew, as many records as were loaded (up to REFRESH_MAX). So does a
// change of what the server reads from the view (#1169): its filters,
// sorts, manual order or footer (windowSpec() in page-rows.ts) start from the first window
// of the new result once the server has the view, and a newer version of
// the database (the view stored, perhaps changed by someone else) loads
// the window anew – the records the browser has are never filtered on
// their own.
import { useCallback, useEffectEvent, useMemo, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { api } from "@/modules/ui/ui/ui";
import { expandRows, mergeDelta, windowState, type RowsDelta, type RowWindowInfo, type WindowWant } from "@/modules/database-model/ui/page-rows";
import type { ColumnSummary } from "@/modules/databases/database-summary";
import type { Row } from "@/modules/shared/types";

export const WINDOW_STEP = 200;
const WINDOW_MAX = 1000;
const REFRESH_MAX = 5000;

type FooterAnswer = { summaries: Record<string, ColumnSummary | null> };
type Footer = FooterAnswer & { key: string; cursor: string | undefined };
type Answer = { total: number; offset: number; rows: RowsDelta["changed"]; cursor: string };
export type RowsUpdate = (rows: Row[], info: RowWindowInfo | undefined) => { rows: Row[]; info: RowWindowInfo };

export function windowUrl(pageId: string, request: { view?: string; query?: string; searchIn?: string; offset?: number; limit?: number; all?: boolean; ids?: boolean; row?: string; csv?: string[]; content?: boolean; summaries?: boolean }) {
  const params = new URLSearchParams();
  if (request.all) params.set("all", "1");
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
  // The search, already waiting for a pause in typing (modules/databases/ui/use-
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
  const wantedView = all ? "" : viewId;
  const wantedQuery = all ? "" : query;
  const wantedColumn = all || !query ? "" : searchIn;
  const wantedSpec = all ? "" : spec;
  const wantedVersion = all ? 0 : version;
  const onePage = !all && page ? page : null;
  const pageOffset = onePage?.offset;
  const pageSize = onePage?.size;
  const want = useMemo(
    (): WindowWant => ({
      viewId: wantedView,
      query: wantedQuery,
      searchIn: wantedColumn,
      all,
      spec: wantedSpec,
      version: wantedVersion,
      ...(pageOffset !== undefined && pageSize !== undefined && { offset: pageOffset, size: pageSize }),
    }),
    [wantedView, wantedQuery, wantedColumn, all, wantedSpec, wantedVersion, pageOffset, pageSize],
  );
  // Up to date: loaded for this view (and page) since the page's records
  // last changed; another page of the same view stays until it arrives.
  const { sameView, current, usable, fresh } = windowState(info, want, cursor);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const onRowsRef = useLiveRef(onRows);
  const loadedRef = useLiveRef(loaded);
  const infoRef = useLiveRef(info);
  const specRef = useLiveRef(want.spec);
  // What was asked for last: never twice for the same state (the window's
  // cursor may run ahead of the page's).
  const request = useRef<{ key: string } | null>(null);
  const receive = useRef<((update: RowsUpdate) => void) | null>(null);
  // Nothing arrives after the view is gone (another page is open by then).
  useSubscription(() => {
    request.current = { key: "" };
    return () => { request.current = null; };
  }, []);
  const loadWindow = useEffectEvent((key: string, pageId: string, role: string | undefined, again: boolean) => {
    if (!request.current || request.current.key === key) return;
    const run = { key };
    request.current = run;
    const before = info;
    setBusy(true);
    (async (): Promise<RowsUpdate> => {
      if (want.all) {
        // Every record: after the first time only what changed.
        if (again && before) {
          const answer = await api<{ rows?: RowsDelta["changed"]; rowsDelta?: RowsDelta; rowsCursor: string; role?: string }>(
            `/api/pages/${pageId}?rows=slim&rowsSince=${encodeURIComponent(before.cursor)}`,
          );
          return (rows) => ({
            rows: answer.rowsDelta ? mergeDelta(rows, answer.rowsDelta, pageId, answer.role || role) : expandRows(answer.rows || [], pageId, answer.role || role),
            info: { ...before, cursor: answer.rowsCursor },
          });
        }
        const answer = await api<Answer>(windowUrl(pageId, { all: true }));
        return () => ({ rows: expandRows(answer.rows, pageId, role), info: { ...want, total: answer.total, cursor: answer.cursor } });
      }
      // A page: exactly its records (#1173).
      if (want.offset !== undefined) {
        const answer = await api<Answer>(windowUrl(pageId, { view: want.viewId, query: want.query, searchIn: want.searchIn, offset: want.offset, limit: want.size }));
        return () => ({ rows: expandRows(answer.rows, pageId, role), info: { ...want, total: answer.total, cursor: answer.cursor } });
      }
      // A window: as many records as were shown (a refresh), else the first.
      const keep = again ? Math.min(REFRESH_MAX, Math.max(WINDOW_STEP, loaded)) : WINDOW_STEP;
      const rows: RowsDelta["changed"] = [];
      let first: Answer | null = null;
      for (let offset = 0; offset < keep; offset += WINDOW_MAX) {
        const answer = await api<Answer>(windowUrl(pageId, { view: want.viewId, query: want.query, searchIn: want.searchIn, offset, limit: Math.min(WINDOW_MAX, keep - offset) }));
        first = first ?? answer;
        rows.push(...answer.rows);
        if (offset + answer.rows.length >= answer.total || answer.rows.length === 0) break;
      }
      const head = first!;
      return () => ({ rows: expandRows(rows, pageId, role), info: { ...want, total: head.total, cursor: head.cursor } });
    })()
      .then((update) => {
        if (run !== request.current) return;
        receive.current?.(update);
        setFailed(false);
      })
      .catch(() => {
        if (run !== request.current) return;
        run.key = "";
        setFailed(true);
      })
      .finally(() => {
        if (run === request.current) setBusy(false);
      });
  });
  useSubscription(() => {
    receive.current = (update) => onRowsRef.current?.(update);
    // The view changed: loaded once the server has it (another page of
    // the same view need not wait).
    if (active && !fresh && !(settling && !sameView))
      loadWindow(`${cursor}|${want.viewId}|${want.query}|${want.searchIn}|${want.all}|${want.spec}|${want.version}|${want.offset ?? ""}|${want.size ?? ""}`, pageId, role, current);
    return () => { receive.current = null; };
  }, [active, fresh, cursor, pageId, want, current, sameView, settling, role, onRowsRef]);
  // The footer's calculations: after the window, again when the records
  // change (the last ones stay until the new ones are there); never those
  // of other filters, sorts or another search.
  const footerKey = `${want.viewId}|${want.query}|${want.searchIn}|${want.spec}|${want.version}`;
  const [footerState, setFooterState] = useState<Footer | null>(null);
  const wantsFooter = active && !all && footer && usable;
  const loadFooter = useCallback(async (): Promise<Footer | null> => {
    if (!wantsFooter) return null;
    const { summaries } = await api<FooterAnswer>(windowUrl(pageId, { view: wantedView, query: wantedQuery, searchIn: wantedColumn, summaries: true }));
    return { key: footerKey, cursor, summaries };
  }, [wantsFooter, cursor, footerKey, pageId, wantedView, wantedQuery, wantedColumn]);
  // One that failed is asked again with the next change.
  useAbortableTask(loadFooter, {
    onSuccess: (loaded) => {
      if (loaded) setFooterState(loaded);
    },
    onError: (cause) => console.warn("Loading the footer calculations failed", cause),
  });
  // The next window, appended (records already there are not repeated).
  // `until`: as many windows as it takes to have that many records (a long
  // table scrolled or jumped far ahead, #1417), up to WINDOW_MAX at a time,
  // each shown as it arrives.
  const more = useRef(false);
  const loadMore = useCallback(async (until = 0) => {
    const shown = infoRef.current;
    const offset = loadedRef.current;
    // Never more of a window loaded for other filters or sorts: the next one
    // is of the view's new result, from its start. A page never grows.
    if (!active || !shown || shown.all || shown.offset !== undefined || more.current || offset === null || offset >= shown.total || (shown.spec ?? "") !== specRef.current) return;
    more.current = true;
    try {
      const want = Math.min(shown.total, Math.max(offset + WINDOW_STEP, until));
      let before = -1;
      for (;;) {
        const from = loadedRef.current;
        if (from === null || from >= want || from === before || (infoRef.current?.spec ?? "") !== (shown.spec ?? "") || specRef.current !== (shown.spec ?? "")) break;
        const answer = await api<Answer>(windowUrl(pageId, { view: shown.viewId, query: shown.query, searchIn: shown.searchIn, offset: from, limit: Math.min(WINDOW_MAX, Math.max(WINDOW_STEP, want - from)) }));
        // Loaded anew meanwhile (a change elsewhere): appended now, these
        // records would leave a hole; asked again from where it ends.
        if (loadedRef.current !== from) continue;
        before = from;
        onRowsRef.current?.((rows, info) => {
          if (!info || info.viewId !== shown.viewId || info.query !== shown.query || (info.searchIn || "") !== (shown.searchIn || "") || info.all || info.spec !== shown.spec) return { rows, info: info ?? shown };
          const known = new Set(rows.map((r) => r.id));
          return { rows: [...rows, ...expandRows(answer.rows.filter((r) => !known.has(String(r.id))), pageId, role)], info: { ...info, total: answer.total } };
        });
        if (!answer.rows.length || from + answer.rows.length >= want) break;
        // The records drawn (and counted) before the next window.
        await new Promise((done) => setTimeout(done));
      }
    } catch {
      setFailed(true);
    }
    more.current = false;
  }, [active, pageId, role, infoRef, loadedRef, onRowsRef, specRef]);
  // "Select all": the ids and versions of every record of the view.
  const selectAll = useCallback(async () => {
    const shown = infoRef.current;
    if (!shown) return [];
    return (await api<{ ids: { id: string; version: number }[] }>(windowUrl(pageId, { view: shown.viewId, query: shown.query, searchIn: shown.searchIn, ids: true }))).ids;
  }, [pageId, infoRef]);
  const csvUrl = useCallback((columns: string[], content = false) => windowUrl(pageId, { view: viewId, query, searchIn, csv: columns, content }), [pageId, viewId, query, searchIn]);
  // The open record, when the window does not have it.
  const [extra, setExtra] = useState<Row | null>(null);
  const loadExtra = useEffectEvent((snapshot: { pageId: string; rowId: string; cursor?: string; role?: string }, signal: AbortSignal) => {
    const { pageId, rowId: id, role } = snapshot;
    api<Answer>(windowUrl(pageId, { row: id }))
      .then((answer) => !signal.aborted && setExtra(answer.rows[0] ? expandRows(answer.rows, pageId, role)[0] : null))
      .catch(() => !signal.aborted && setExtra(null));
  });
  useSubscription(() => {
    const controller = new AbortController();
    if (active && rowId) loadExtra({ pageId, rowId, cursor, role }, controller.signal);
    else setExtra(null);
    return () => controller.abort();
  }, [active, pageId, rowId, cursor, role]);
  return {
    active,
    // The view shows a window (not every record).
    window: active && !all,
    ready: !active || usable,
    busy,
    failed,
    total: active && usable ? info!.total : null,
    summaries: active && usable && !all && footerState?.key === footerKey ? footerState.summaries : undefined,
    loadMore,
    selectAll,
    csvUrl,
    extra: active && extra && extra.id === rowId ? extra : null,
  };
}
