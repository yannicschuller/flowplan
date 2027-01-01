"use client";
// Records shown where they were just put – an entry dropped on another day of
// a calendar – from the moment they are let go until the reloaded records
// are there. Kept by the view itself: it is also shown where the page has no
// optimistic layers (a linked database, the second pane, a dashboard), and a
// large database loads its records only after the change is answered.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Row } from "@/lib/types";

// `version`: the record's when it was put there – with a newer one the
// server's values are there. `answered`: the change is saved.
type Landing = { version: number; cells: Record<string, unknown>; answered?: boolean };
// Saved, but the reload never came (a request lost on the way): the record
// shows what is known then, and can be moved again.
const RELOAD_MS = 10_000;

export function useLandings(rows: Row[]) {
  const [landings, setLandings] = useState<ReadonlyMap<string, Landing>>(() => new Map());
  // Also read by gestures that began in an earlier render.
  const now = useRef(landings);
  const latest = useRef(rows);
  latest.current = rows;
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const change = useCallback((edit: (next: Map<string, Landing>) => void) => {
    const next = new Map(now.current);
    edit(next);
    setLandings((now.current = next));
  }, []);
  useEffect(() => {
    const waiting = timers.current;
    return () => waiting.forEach(clearTimeout);
  }, []);
  // The reloaded record is there, or gone from the view.
  const arrived = (id: string, landing: Landing) => latest.current.find((r) => r.id === id)?.version !== landing.version;
  useEffect(() => {
    const over = [...now.current].filter(([id, landing]) => landing.answered && arrived(id, landing));
    if (over.length) change((next) => over.forEach(([id]) => next.delete(id)));
  }, [rows, change]);
  const shown = useMemo(
    () =>
      landings.size
        ? rows.map((r) => {
            const landing = landings.get(r.id);
            return landing?.version === r.version ? { ...r, cells: { ...r.cells, ...landing.cells } } : r;
          })
        : rows,
    [rows, landings],
  );
  return {
    rows: shown,
    // Changes not answered yet, and a record whose change is on its way: its
    // next one waits until this one is there.
    saving: [...landings.values()].some((landing) => !landing.answered),
    has: (id: string) => now.current.has(id),
    // Shows the record with `cells` while `save` runs; refused, it is back
    // where it was and the error is the caller's.
    async land(row: Row, cells: Record<string, unknown>, save: () => Promise<unknown>) {
      const landing: Landing = { version: row.version, cells };
      const mine = () => now.current.get(row.id) === landing;
      change((next) => next.set(row.id, landing));
      try {
        await save();
      } catch (error) {
        if (mine()) change((next) => next.delete(row.id));
        throw error;
      }
      landing.answered = true;
      change(() => {});
      if (!mine()) return;
      if (arrived(row.id, landing)) return change((next) => next.delete(row.id));
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        if (mine()) change((next) => next.delete(row.id));
      }, RELOAD_MS);
      timers.current.add(timer);
    },
  };
}
