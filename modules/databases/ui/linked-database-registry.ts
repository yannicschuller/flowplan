// The linked databases shown right now (#853): each mounted block of a
// document registers its source here once loaded, so "+ Eigenschaft" of the
// same page can offer to open that database's properties. Only what the
// person can already see (the block loaded its source).
import { useSyncExternalStore } from "react";

export type ShownLinkedDatabase = {
  // The block in the host document.
  block: string;
  // The host page; hostRow when the block sits in a record's content.
  host: string;
  hostRow?: string;
  source: string;
  title: string;
};
let shown: ShownLinkedDatabase[] = [];
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

export function registerLinkedDatabase(entry: ShownLinkedDatabase) {
  shown = [...shown.filter((e) => !(e.block === entry.block && e.host === entry.host && e.hostRow === entry.hostRow)), entry];
  changed();
  return () => {
    const next = shown.filter((e) => e !== entry);
    if (next.length === shown.length) return;
    shown = next;
    changed();
  };
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const none: ShownLinkedDatabase[] = [];
// The sources linked in a page's own document (not in records' contents),
// each once, in the order the blocks appeared.
export function useLinkedDatabasesOf(pageId: string | undefined) {
  const all = useSyncExternalStore(subscribe, () => shown, () => none);
  if (!pageId) return none;
  const seen = new Set<string>();
  return all.filter((e) => {
    if (e.host !== pageId || e.hostRow || seen.has(e.source)) return false;
    seen.add(e.source);
    return true;
  });
}
