"use client";
// Moves of records by hand (a drag, the arrows on a handle) the server has not
// answered yet. Each shows at once, and they are sent one after the other with
// the version the one before led to, so the next record can be moved while one
// is saved. A refused move leaves the list, and its record goes back.
import { useEffect, useMemo, useState } from "react";
import { applyRowMove, type PageLike } from "@/lib/optimistic-commands";
import type { Page } from "@/lib/types";

type Shown = Omit<PageLike, "page">;
type Move = Parameters<typeof applyRowMove>[1] & { version: number; rowVersion: number };
type Change = { from: string; to: string } | undefined;

// Two moves of the same record as one, while the first is not sent yet (a held
// arrow key asks for thirty a second); null when they do not follow each other.
function joined<M extends Move>(first: M, next: M): M | null {
  if (first.rowId !== next.rowId || first.viewId !== next.viewId || first.clearSorts || next.clearSorts) return null;
  const follows = (a: Change, b: Change) => (a ? a.to === b?.from : !b);
  if (!follows(first.group, next.group) || !follows(first.subgroup, next.subgroup)) return null;
  return {
    ...next,
    ...(first.group && next.group ? { group: { from: first.group.from, to: next.group.to } } : {}),
    ...(first.subgroup && next.subgroup ? { subgroup: { from: first.subgroup.from, to: next.subgroup.to } } : {}),
  };
}

export type WaitingMove<M extends Move> = {
  // As it will be sent: a later move of the same record may have joined it.
  move: M;
  // Another move was on its way when it was made.
  second: boolean;
  // Resolves once it is its turn; false when it is not to be sent any more.
  turn: () => Promise<boolean>;
};
type Entry<M extends Move> = WaitingMove<M> & { sent: boolean; over: boolean; done: Promise<unknown> };

export function useMoveQueue<D extends Shown, M extends Move>(data: D, page: Page) {
  const [moves, setMoves] = useState<M[]>([]);
  const [unsent, setUnsent] = useState(false);
  const queue = useMemo(() => {
    let list: Entry<M>[] = [];
    let last: Promise<unknown> = Promise.resolve();
    // The database's version before and after each of these moves. A move is
    // taken only with the current one, so nobody else's change is between.
    const versions = new Map<number, number>();
    const show = () => setMoves(list.map((entry) => entry.move));
    const count = () => setUnsent(list.some((entry) => entry.second && !entry.sent));
    const follow = (version: number): number => {
      const next = versions.get(version);
      return next !== undefined && next > version ? follow(next) : version;
    };
    return {
      pending: () => list.length > 0,
      // The newest version known: these moves' own counted on from `version`.
      follow,
      // What the server answered to a move sent with `version`.
      answered<T>(version: number, result: T) {
        const now = (result as { version?: unknown } | null)?.version;
        if (typeof now === "number") versions.set(version, now);
        return result;
      },
      refused: () => versions.clear(),
      // Once every move so far is saved: the version they led to.
      async saved(version: number) {
        while (list.length) await last;
        return follow(version);
      },
      // `send` answers with nothing when the move was refused.
      add(move: M, send: (waiting: WaitingMove<M>) => Promise<unknown>): Promise<unknown> {
        const before = last,
          previous = list.at(-1),
          both = previous && !previous.sent ? joined(previous.move, move) : null;
        if (previous && both) {
          previous.move = both;
          show();
          return previous.done;
        }
        const entry: Entry<M> = {
          move,
          second: list.length > 0,
          sent: false,
          over: false,
          turn: async () => {
            await before;
            entry.sent = !entry.over;
            count();
            return entry.sent;
          },
          done: Promise.resolve(),
        };
        list = [...list, entry];
        show();
        count();
        entry.done = send(entry).then((result) => {
          if (entry.over) return result;
          // What the same record was to do next started from this move.
          for (const other of list) if (other === entry || (!result && other.move.rowId === move.rowId)) other.over = true;
          list = list.filter((other) => !other.over);
          show();
          count();
          return result;
        });
        last = entry.done;
        return entry.done;
      },
    };
  }, []);
  // Leaving the page while a move has not even been sent: the browser asks.
  useEffect(() => {
    if (!unsent) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);
  // Dropping the view's sort needs the sorted order, which the server has.
  const shown = useMemo(() => {
    const before: D & { page: Page } = { ...data, page };
    const after = moves.reduce((d, move) => (move.clearSorts ? d : applyRowMove(d, move)), before);
    return after === before ? data : after;
  }, [data, page, moves]);
  return { data: shown, queue };
}
