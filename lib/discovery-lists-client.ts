import { useSyncExternalStore } from "react";
import { DEFAULT_DISCOVERY_LISTS, discoveryListsOf, sameDiscoveryLists, type DiscoveryLists } from "./discovery-lists";
import { ownSettingSaved } from "./own-setting-saves";
import { forgetRecordContexts } from "./record-context-client";

// How "Verlinkt von", "Nicht verlinkte Erwähnungen" and "Verwandte Seiten"
// list their entries (#2011, lib/discovery-lists.ts) in the browser: set from
// the bootstrap (components/workspace-app.tsx) and by the settings. Other
// tabs and devices load the bootstrap again when it changes (profile.*).
// `saved` counts the choices the server knows: the lists on screen are
// asked for again with each (it leaves entries out, not the browser).
type State = { lists: DiscoveryLists; saved: number };
const listeners = new Set<() => void>();
let current: State = { lists: DEFAULT_DISCOVERY_LISTS, saved: 0 };
// A save on its way wins over a bootstrap loaded meanwhile.
let pending = 0;
let primed = false;

function setCurrent(next: State) {
  if (next.saved === current.saved && sameDiscoveryLists(next.lists, current.lists)) return;
  if (next.saved !== current.saved) forgetRecordContexts();
  current = next;
  listeners.forEach((listener) => listener());
}
export const discoveryLists = () => current.lists;
// The first bootstrap, while rendering: no listener is told.
export function primeDiscoveryLists(value: unknown) {
  if (primed || value === undefined) return;
  primed = true;
  current = { ...current, lists: discoveryListsOf(value) };
}
export function setDiscoveryListsFromServer(value: unknown) {
  if (pending || value === undefined) return;
  primed = true;
  const lists = discoveryListsOf(value);
  if (!sameDiscoveryLists(lists, current.lists)) setCurrent({ lists, saved: current.saved + 1 });
}

type Mutate = (body: Record<string, unknown>) => Promise<unknown>;
// At once here, then in the account (profile.discoveryLists); back to the
// previous choice when that fails.
export async function saveDiscoveryLists(mutate: Mutate, patch: Partial<DiscoveryLists>) {
  const before = current;
  const lists = discoveryListsOf({ ...current.lists, ...patch });
  setCurrent({ ...current, lists });
  pending++;
  try {
    await mutate({ action: "profile.discoveryLists", discoveryLists: lists });
    setCurrent({ lists: current.lists, saved: current.saved + 1 });
  } catch (e) {
    if (current.lists === lists) setCurrent({ ...current, lists: before.lists });
    throw e;
  } finally {
    pending--;
    ownSettingSaved();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDiscoveryLists(): DiscoveryLists {
  return useSyncExternalStore(subscribe, discoveryLists, () => DEFAULT_DISCOVERY_LISTS);
}
export function useDiscoveryListsSaved(): number {
  return useSyncExternalStore(subscribe, () => current.saved, () => 0);
}

// Groups folded in this tab, per list ("backlinks", …) and group.
const folded = new Set<string>();
let foldChange = 0;
const foldKey = (list: string, group: string) => `${list}:${group}`;
export const groupFolded = (list: string, group: string) => folded.has(foldKey(list, group));
export function toggleGroupFold(list: string, group: string) {
  const key = foldKey(list, group);
  if (!folded.delete(key)) folded.add(key);
  foldChange++;
  listeners.forEach((listener) => listener());
}
export function useGroupFolds(): number {
  return useSyncExternalStore(subscribe, () => foldChange, () => 0);
}
