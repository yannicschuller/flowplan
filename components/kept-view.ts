"use client";
// What a large database's table shows while the records for another search,
// filter or sort are on their way (components/row-window.ts `stale`): the
// records it has, found and ordered as they were before. Never by the new
// filter – the browser has only a window of them, a few matches of many
// (tests/row-window-filter.test.ts). Another manual order alone shows at
// once: a dragged record stays where it was let go. When they did not come,
// what was shown last is still what there is while they are asked for again.
import { useRef } from "react";
import type { View } from "@/lib/types";

type Shown = { view: View; query: string; searchIn: string };
const records = ({ view, query, searchIn }: Shown) => JSON.stringify([query, query && searchIn, view.filters || [], view.filterGroup ?? null, view.sorts || []]);

export function useKeptView(ready: boolean, view: View, query: string, searchIn: string): Shown {
  const now = { view, query, searchIn };
  const last = useRef<Shown>(now);
  if (!ready && last.current.view.id === view.id && records(last.current) !== records(now)) return last.current;
  return (last.current = now);
}
