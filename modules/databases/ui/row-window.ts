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
// anew, as many records as were loaded (up to REFRESH_MAX).
import { useCallback, useEffectEvent, useMemo, useRef, useState } from "react";
import { useDebouncedValue } from "@/modules/ui/ui/browser-effects";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { api } from "@/modules/ui/ui/ui";
import { expandRows, mergeDelta, type RowsDelta, type RowWindowInfo } from "@/modules/database-model/ui/page-rows";
import type { Row } from "@/modules/shared/types";

export const WINDOW_STEP = 200;
const WINDOW_MAX = 1000;
const REFRESH_MAX = 5000;
// The search waits for a pause in typing.
const QUERY_PAUSE_MS = 250;

type Answer = { total: number; offset: number; rows: RowsDelta["changed"]; cursor: string; summaries?: RowWindowInfo["summaries"] };
export type RowsUpdate = (rows: Row[], info: RowWindowInfo | undefined) => { rows: Row[]; info: RowWindowInfo };

export function windowUrl(pageId: string, request: { view?: string; query?: string; offset?: number; limit?: number; all?: boolean; ids?: boolean; row?: string; csv?: string[]; content?: boolean }) {
  const params = new URLSearchParams();
  if (request.all) params.set("all", "1");
  else if (request.row) params.set("row", request.row);
  else {
    if (request.view) params.set("view", request.view);
    if (request.query) params.set("q", request.query);
    if (request.ids) params.set("select", "ids");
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
const seqOf = (cursor: string | undefined) => Number(/^(\d+)\./.exec(cursor || "")?.[1] ?? -1);
// What the person may see (the cursor's print, modules/databases/row-delta.ts).
const printOf = (cursor: string | undefined) => (cursor || "").split(".")[1] || "";

export function useRowWindow({
  pageId,
  paged,
  cursor,
  role,
  viewId,
  query,
  all,
  info,
  loaded,
  rowId,
  onRows,
  page,
}: {
  pageId: string;
  // The page's answer had no records (rowsPaged); without onRows the view
  // cannot keep any (a database shown elsewhere loads its records whole).
  paged: boolean;
  cursor: string | undefined;
  role: string | undefined;
  viewId: string;
  query: string;
  // The view needs every record.
  all: boolean;
  info: RowWindowInfo | undefined;
  loaded: number;
  // The open record: loaded on its own when it is not in the window.
  rowId: string | null;
  onRows?: (update: RowsUpdate) => void;
  // A table in pages (#1173): the page to load instead of a growing window.
  page?: { offset: number; size: number } | null;
}) {
  const active = paged && !!onRows;
  const search = useDebouncedValue(query, query ? QUERY_PAUSE_MS : 0);
  const wantedView = all ? "" : viewId;
  const wantedQuery = all ? "" : search;
  const onePage = !all && page ? page : null;
  const pageOffset = onePage?.offset;
  const pageSize = onePage?.size;
  const want = useMemo(
    () => ({ viewId: wantedView, query: wantedQuery, all, ...(pageOffset !== undefined && pageSize !== undefined && { offset: pageOffset, size: pageSize }) }),
    [wantedView, wantedQuery, all, pageOffset, pageSize],
  );
  const sameView = !!info && info.viewId === want.viewId && info.query === want.query && info.all === want.all;
  const current = sameView && info!.offset === want.offset && info!.size === want.size;
  // Another page of the same view: the one shown stays until it arrives.
  const usable = current || (!!onePage && sameView);
  // Up to date: loaded since the page's records last changed.
  const fresh = current && printOf(info!.cursor) === printOf(cursor) && seqOf(info!.cursor) >= seqOf(cursor);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const onRowsRef = useLiveRef(onRows);
  const loadedRef = useLiveRef(loaded);
  const infoRef = useLiveRef(info);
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
        const answer = await api<Answer>(windowUrl(pageId, { view: want.viewId, query: want.query, offset: want.offset, limit: want.size }));
        return () => ({ rows: expandRows(answer.rows, pageId, role), info: { ...want, total: answer.total, cursor: answer.cursor, ...(answer.summaries ? { summaries: answer.summaries } : {}) } });
      }
      // A window: as many records as were shown (a refresh), else the first.
      const keep = again ? Math.min(REFRESH_MAX, Math.max(WINDOW_STEP, loaded)) : WINDOW_STEP;
      const rows: RowsDelta["changed"] = [];
      let first: Answer | null = null;
      for (let offset = 0; offset < keep; offset += WINDOW_MAX) {
        const answer = await api<Answer>(windowUrl(pageId, { view: want.viewId, query: want.query, offset, limit: Math.min(WINDOW_MAX, keep - offset) }));
        first = first ?? answer;
        rows.push(...answer.rows);
        if (offset + answer.rows.length >= answer.total || answer.rows.length === 0) break;
      }
      const head = first!;
      return () => ({ rows: expandRows(rows, pageId, role), info: { ...want, total: head.total, cursor: head.cursor, ...(!!head.summaries && { summaries: head.summaries }) } });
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
    if (active && !fresh) loadWindow(`${cursor}|${want.viewId}|${want.query}|${want.all}|${want.offset ?? ""}|${want.size ?? ""}`, pageId, role, current);
    return () => { receive.current = null; };
  }, [active, fresh, cursor, pageId, want, current, role, onRowsRef]);
  // The next window, appended (records already there are not repeated).
  const more = useRef(false);
  const loadMore = useCallback(async () => {
    const shown = infoRef.current;
    const offset = loadedRef.current;
    if (!active || !shown || shown.all || shown.offset !== undefined || more.current || offset === null || offset >= shown.total) return;
    more.current = true;
    try {
      const answer = await api<Answer>(windowUrl(pageId, { view: shown.viewId, query: shown.query, offset, limit: WINDOW_STEP }));
      onRowsRef.current?.((rows, info) => {
        if (!info || info.viewId !== shown.viewId || info.query !== shown.query || info.all) return { rows, info: info ?? shown };
        const known = new Set(rows.map((r) => r.id));
        return { rows: [...rows, ...expandRows(answer.rows.filter((r) => !known.has(String(r.id))), pageId, role)], info: { ...info, total: answer.total } };
      });
    } catch {
      setFailed(true);
    }
    more.current = false;
  }, [active, pageId, role, infoRef, loadedRef, onRowsRef]);
  // "Select all": the ids and versions of every record of the view.
  const selectAll = useCallback(async () => {
    const shown = infoRef.current;
    if (!shown) return [];
    return (await api<{ ids: { id: string; version: number }[] }>(windowUrl(pageId, { view: shown.viewId, query: shown.query, ids: true }))).ids;
  }, [pageId, infoRef]);
  const csvUrl = useCallback((columns: string[], content = false) => windowUrl(pageId, { view: viewId, query, csv: columns, content }), [pageId, viewId, query]);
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
    summaries: active && usable && !all ? info!.summaries : undefined,
    loadMore,
    selectAll,
    csvUrl,
    extra: active && extra && extra.id === rowId ? extra : null,
  };
}
