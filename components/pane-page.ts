"use client";
// The page of a frame beside the main one (components/split-pane.tsx): its
// kept copy (lib/swr-cache.ts, the one the main frame keeps too) at once,
// the fresh answer over it, and what changes elsewhere while it is open –
// asked for as the main frame does: of a database only what changed since
// the last answer (components/page-rows.ts), an empty 304 while nothing did,
// which renders nothing.
import { useCallback, useEffect, useRef, useState } from "react";
import { appCache, pageKey, type CachePolicy } from "@/lib/swr-cache";
import { visiblePoll } from "@/lib/visible-poll";
import type { Page, Row } from "@/lib/types";
import { pageRequest, withPageRows, type RowWindowInfo } from "./page-rows";
import type { RowsUpdate } from "./row-window";
import { ApiError, apiIfChanged, reportError } from "./ui";
import { PAGE_GAP_MS, POLL_REFRESH_MS, PRESENCE_REFRESH_MS } from "./use-workspace-signals";
import { useWorkspaceChanges } from "./use-workspace-changes";

// A reload without an answer for this long is not waited for any more.
const HANGS_MS = 30_000;

type PaneAnswer = {
  page: Page;
  rows?: Row[];
  rowsWindow?: RowWindowInfo;
  related?: Record<string, Row[]>;
  dashboard?: { tiles: object[] };
};

// The pages whose change shows here: the page itself, the databases its
// relations point to, and what a dashboard's tiles are about.
export function watchedPages(pageId: string, data: PaneAnswer | null) {
  const tiles = (data?.dashboard?.tiles ?? []).flatMap((tile) => ("source" in tile && typeof tile.source === "string" ? [tile.source] : []));
  return [pageId, ...Object.keys(data?.related ?? {}), ...tiles];
}

export function usePanePage<T extends PaneAnswer>({
  pageId,
  workspaceId,
  cachePolicy,
  live,
}: {
  pageId: string;
  workspaceId: string;
  // How a page may be kept (components/workspace-app.tsx).
  cachePolicy: (data: unknown) => CachePolicy;
  // The workspace's live signal arrives: the timed reload is a safety net.
  live: boolean;
}) {
  // The kept copy, so a page open in the main frame shows here at once, also
  // without a server.
  const kept = (id: string) => {
    const value = appCache().get<T>(pageKey(id))?.value;
    return value && value.page.workspace_id === workspaceId ? value : null;
  };
  const [data, setData] = useState<T | null>(() => kept(pageId)),
    // Why the page could not be shown; null while it loads or is there.
    [failed, setFailed] = useState<unknown>(null);
  const current = useRef(pageId);
  current.current = pageId;
  const shown = useRef(data);
  shown.current = data;
  const policy = useRef(cachePolicy);
  policy.current = cachePolicy;
  // Reloads overlap (after a change, on the signal): the newest one shown
  // wins, an older answer coming later would put back the state before it.
  const count = useRef(0),
    applied = useRef<{ count: number; answer: T | null }>({ count: 0, answer: null });
  const reload = useCallback(async () => {
    const id = current.current;
    const turn = ++count.current;
    try {
      const answer = await apiIfChanged<T>(pageRequest(id, shown.current));
      if (current.current !== id || turn < applied.current.count) return;
      // The same object again (304), and it shows: nothing to draw.
      const same = applied.current.answer === answer && shown.current?.page.id === id;
      applied.current = { count: turn, answer };
      if (same) return;
      setFailed(null);
      setData((before) => withPageRows(answer, before));
    } catch (error) {
      // Overtaken by a newer answer: nothing is wrong.
      if (current.current !== id || turn < applied.current.count) return;
      // Gone or no longer allowed: the kept copy goes too. Not on the word
      // of a proxy while the server restarts (#284).
      if (error instanceof ApiError && !error.transient && [403, 404, 423].includes(error.status)) {
        appCache().delete(pageKey(id));
        applied.current = { count: turn, answer: null };
        setData(null);
        setFailed(error);
      }
      // Otherwise (offline, the server restarting) the copy shown stays,
      // as in the main frame (#332); without one the page is not available.
      else if (shown.current?.page.id !== id) setFailed(error);
      throw error;
    }
  }, []);
  // The kept copy for the next visit, in either frame.
  useEffect(() => {
    if (!data || data.page.id !== current.current) return;
    const cache = appCache(),
      key = pageKey(data.page.id);
    if (cache.get(key)?.value !== data) cache.set(key, data, { version: data.page.updated_at, policy: policy.current(data) });
  }, [data]);
  useEffect(() => {
    const copy = kept(pageId);
    applied.current = { count: count.current, answer: null };
    setData(copy);
    setFailed(null);
    // With a kept copy showing, the failed fetch says nothing: the offline
    // icon in the top bar does (as in the main frame).
    // Without one the frame itself says it (LoadFailed, PageMissing).
    reload().catch((error) => copy && shown.current && reportError(error, { background: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kept() reads the cache once per page
  }, [pageId, reload]);
  // Databases and dashboards follow changes made elsewhere (documents sync live).
  const follows = !!data && data.page.kind !== "document";
  // One at a time. A change told while one runs is asked for after it: its
  // answer may be from before the change. One that hangs (the network
  // changed) holds the next ones up only for a while.
  const running = useRef(-Infinity),
    missed = useRef(false);
  const again = useCallback(
    async (changed: boolean) => {
      if (Date.now() - running.current < HANGS_MS) return void (missed.current ||= changed);
      let own: number;
      do {
        own = running.current = Date.now();
        missed.current = false;
        await reload().catch(() => {});
        if (running.current !== own) return;
      } while (missed.current);
      running.current = -Infinity;
    },
    [reload],
  );
  useWorkspaceChanges(() => void again(true), watchedPages(pageId, data), follows, PAGE_GAP_MS);
  useEffect(() => (follows ? visiblePoll(() => void again(false), live ? PRESENCE_REFRESH_MS : POLL_REFRESH_MS) : undefined), [follows, live, again]);
  // A large database's records as its view loaded them (components/row-window.ts).
  const setRows = useCallback((update: RowsUpdate) => {
    setData((before) => {
      if (!before || before.page.id !== current.current) return before;
      const next = update(before.rows || [], before.rowsWindow);
      return { ...before, rows: next.rows, rowsWindow: next.info };
    });
  }, []);
  const retry = useCallback(() => {
    setFailed(null);
    void reload().catch(() => {});
  }, [reload]);
  return { data, failed, reload, retry, setRows };
}
