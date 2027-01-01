"use client";
// A database that shows beside the open page: a view on a dashboard, a
// record opened from a relation. Loaded as the main frame loads it – the
// copy this tab keeps (lib/swr-cache.ts) at once, records slim, afterwards
// only what changed since (components/page-rows.ts) – and loaded again when
// the live signal names it or a database its relations point to.
import { useCallback, useEffect, useRef, useState } from "react";
import { appCache, pageCachePolicy, pageKey } from "@/lib/swr-cache";
import type { Page } from "@/lib/types";
import type { DatabaseData } from "./database-view";
import { pageRequest, withPageRows } from "./page-rows";
import type { RowsUpdate } from "./row-window";
import { ApiError, apiWithTag } from "./ui";
import { usePacedReload } from "./use-paced-reload";
import { useUnlockWatch } from "./use-unlock-watch";

export type SideData = DatabaseData & { page: Page };
// The server's own no: no access (any more), the page gone or locked.
export const sideRefused = (error: unknown) => error instanceof ApiError && !error.transient && [403, 404, 423].includes(error.status);
// Records kept for the next opening, at most.
const KEPT_ROWS = 10_000;

// Two views of one database ask in the same moment (the dashboard opens,
// the signal comes): one request for both. Only then – an answer under way
// for longer may be from before the change that is asked about.
const MOMENT_MS = 50;
const asked = new Map<string, { at: number; answer: Promise<unknown> }>();
export function askTogether<T>(url: string, tag: string | null): ReturnType<typeof apiWithTag<T>> {
  const key = `${tag ?? ""}\n${url}`;
  const known = asked.get(key);
  // The timer may come late (a tab in the background): by the clock as well.
  if (known && Math.abs(Date.now() - known.at) < MOMENT_MS) return known.answer as ReturnType<typeof apiWithTag<T>>;
  const entry = { at: Date.now(), answer: apiWithTag<T>(url, tag) };
  asked.set(key, entry);
  // Not once it is there either: who asks after it wants the next one.
  const over = () => void (asked.get(key) === entry && asked.delete(key));
  entry.answer.then(over, over);
  setTimeout(over, 0);
  return entry.answer;
}

export function useSidePage<T extends SideData>(
  pageId: string,
  {
    rows,
    pages,
    timer,
  }: {
    // "window": a large database in windows (the view gets `onRows`);
    // "slim": always every record.
    rows: "window" | "slim";
    pages: Page[];
    // Asked for again now and then as well, without a signal.
    timer: boolean;
  },
) {
  const kept = (id: string) => {
    const value = appCache().get<T>(pageKey(id))?.value;
    return value?.database && value.rows && !(rows === "slim" && value.rowsPaged) ? value : null;
  };
  const [data, setData] = useState<T | null>(() => kept(pageId)),
    // Why it does not show; null while it loads or is there.
    [failed, setFailed] = useState<unknown>(null),
    // Asked for since it was opened: until then a record missing in the
    // kept copy may just be new.
    [checked, setChecked] = useState(false);
  // `turn`: answers for a page no longer shown are dropped; `asked`: so is
  // one overtaken by the next (lib/paced-reload.ts, one that hung); `seen`:
  // the last answer's address and ETag.
  const state = useRef({ data, failed: null as unknown, checked: false, turn: 0, asked: 0, seen: null as { url: string; tag: string | null } | null });
  const put = useCallback((next: T | null) => {
    state.current.data = next;
    setData(next);
  }, []);
  const check = useCallback((now: boolean) => {
    if (state.current.checked !== now) setChecked((state.current.checked = now));
  }, []);
  const load = usePacedReload(
    async () => {
      const turn = state.current.turn,
        nth = ++state.current.asked;
      const latest = () => turn === state.current.turn && nth === state.current.asked;
      const before = state.current.data;
      const url = pageRequest(pageId, before, rows);
      try {
        const { seen } = state.current;
        const answer = await askTogether<T>(url, seen?.url === url ? seen.tag : null);
        if (!latest()) return;
        if (answer) {
          state.current.seen = { url, tag: answer.tag };
          put(withPageRows(answer.data, state.current.data));
        }
        // Not set again while it is: nothing renders for an unchanged answer.
        if (state.current.failed) setFailed((state.current.failed = null));
        check(true);
      } catch (error) {
        if (latest()) {
          if (sideRefused(error)) {
            appCache().delete(pageKey(pageId));
            state.current.seen = null;
            put(null);
          }
          // Offline or the server restarting: what is shown stays.
          if (!state.current.data) setFailed((state.current.failed = error));
          check(true);
        }
        throw error;
      }
    },
    { pages: [pageId, ...Object.keys(data?.related ?? {})], settled: !!data || failed !== null, timer, of: pageId },
  );
  // Behind a protection or a journal PIN: closed as soon as the unlock ends.
  useUnlockWatch(data, load);
  const open = useCallback(() => {
    setFailed((state.current.failed = null));
    load().catch(() => {});
  }, [load]);
  useEffect(() => {
    const now = state.current;
    now.turn++;
    now.seen = null;
    put(kept(pageId));
    check(false);
    open();
    return () => void now.turn++;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kept() reads the cache once per page
  }, [pageId, open, put, check]);
  const place = useRef(pages);
  place.current = pages;
  useEffect(() => {
    if (!data || data.page.id !== pageId || (data.rows?.length ?? 0) > KEPT_ROWS) return;
    appCache().set(pageKey(pageId), data, { version: data.page.updated_at, policy: pageCachePolicy(data, place.current) === "none" ? "none" : "memory" });
  }, [data, pageId]);
  // A large database's records as the view loaded them (components/row-window.ts).
  const onRows = useCallback(
    (update: RowsUpdate) => {
      const before = state.current.data;
      if (!before) return;
      const next = update(before.rows || [], before.rowsWindow);
      put({ ...before, rows: next.rows, rowsWindow: next.info });
    },
    [put],
  );
  return { data: data && data.page.id === pageId ? data : null, failed, checked, load, open, onRows };
}
