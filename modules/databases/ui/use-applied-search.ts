"use client";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useDeferredValue, useState } from "react";
// The search of a database view as it is applied to the records: the
// field shows every letter at once, the records follow. In a large
// database (SEARCH_INSTANT_ROWS records or more) filtering 70,000 records
// took a few hundred milliseconds per letter, so the search waits until
// typing pauses (SEARCH_DELAY_MS); a smaller one searches as you type. A
// database whose records the server searches (#383) waits the same pause
// once, then asks (modules/databases/ui/row-window.ts); its index answers well within
// it (#1170), so the pause is short.
// Either way the filtering is a deferred update (useDeferredValue): a
// letter typed meanwhile goes first. Clearing the search applies at once.
export const SEARCH_INSTANT_ROWS = 2000;
export const SEARCH_DELAY_MS = 150;
export function searchDelay(rows: number) {
  return rows < SEARCH_INSTANT_ROWS ? 0 : SEARCH_DELAY_MS;
}
export function useAppliedSearch(query: string, rows: number) {
  const delay = searchDelay(rows);
  const [settled, setSettled] = useState(query);
  // Cleared: no older search comes back while the next one waits.
  if (!query && settled) setSettled("");
  useSubscription(() => {
    const timer = delay && query ? setTimeout(() => setSettled(query), delay) : undefined;
    return () => clearTimeout(timer);
  }, [query, delay]);
  return useDeferredValue(!delay || !query ? query : settled);
}
