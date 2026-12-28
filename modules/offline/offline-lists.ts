// The waiting changes of a person on this device, shared by all tabs: every
// change is a stored entry of its own. One list under one name was written
// whole by every tab from what it knew, and the last one to write dropped
// what another had added. Adding, changing and removing one entry touches no
// other; a tab hears of the others' through the "storage" event.
import { z } from "zod";
import { queueKey, queueKeys, type Conflict, type QueuedChange } from "./offline-queue";
import type { FailedChange } from "./offline-create";

export type ListStore = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
type Lists = { queue: QueuedChange; failed: FailedChange; conflicts: Conflict };
type Name = keyof Lists;
// Where versions before 0.17.1 kept the whole list.
const wholeKey = (userId: string, name: Name) => queueKeys(userId)[name];
const prefixOf = (userId: string, name: Name) => `${queueKey(userId)}:${name}/`;
const changeOf = (item: Lists[Name]) => ("change" in item ? item.change : item);
const named = z.looseObject({ id: z.string() });
const complete = (item: Lists[Name]) => z.util.isObject(item) && named.safeParse(changeOf(item)).success;
// `order`: the place in the list, by when it was added.
type Entry<T> = { order: number; item: T };

const namesOf = (store: ListStore, prefix: string) => {
  const names: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const name = store.key(i);
    if (name?.startsWith(prefix)) names.push(name);
  }
  return names;
};
function parse<T>(raw: string | null): T | null {
  try {
    if (raw === null) return null;
    const value: T = JSON.parse(raw);
    return value;
  } catch {
    return null;
  }
}
const whole = <N extends Name>(store: ListStore, userId: string, name: N) => {
  const list = parse<Lists[N][]>(store.getItem(wholeKey(userId, name)));
  return Array.isArray(list) ? list.filter(complete) : [];
};

export function openList<N extends Name>(store: ListStore, userId: string, name: N) {
  type T = Lists[N];
  const prefix = prefixOf(userId, name);
  const keyOf = (item: T) => prefix + changeOf(item).id;
  // As read before: an entry that did not change stays the same object.
  const known = new Map<string, { raw: string; entry: Entry<T> }>();
  // What the device had no room for: only in this tab.
  const unstored = new Map<string, Entry<T>>();
  const put = (key: string, entry: Entry<T>) => {
    try {
      store.setItem(key, JSON.stringify(entry));
      unstored.delete(key);
      return true;
    } catch {
      unstored.set(key, entry);
      return false;
    }
  };
  const entries = () => {
    const found = new Map<string, Entry<T>>();
    try {
      for (const key of namesOf(store, prefix)) {
        const raw = store.getItem(key);
        let last = known.get(key);
        if (raw !== null && last?.raw !== raw) {
          const entry = parse<Entry<T>>(raw);
          if (!entry || !complete(entry.item)) continue;
          known.set(key, (last = { raw, entry }));
        }
        if (raw !== null && last) found.set(key, last.entry);
      }
    } catch {}
    for (const [key, entry] of unstored) found.set(key, entry);
    for (const key of known.keys()) if (!found.has(key)) known.delete(key);
    return found;
  };
  // An earlier version's list, also one a tab still running it wrote just
  // now: taken apart, in its order.
  const takeApart = () => {
    try {
      const items = whole(store, userId, name);
      if (!items.length) return;
      const there = entries();
      let order = 0,
        stored = true;
      for (const item of items) {
        order = Math.max(changeOf(item).at || 0, order + 1);
        // Only in this tab so far (no room before): it needs a place, too.
        const mine = unstored.get(keyOf(item));
        if (mine || !there.has(keyOf(item))) stored = put(keyOf(item), mine ?? { order, item }) && stored;
      }
      if (stored) store.removeItem(wholeKey(userId, name));
    } catch {}
  };
  // What leaves the list leaves the earlier version's list as well, which
  // stays as long as the device has no room for its entries.
  const forget = (gone: Set<string>) => {
    try {
      const items = whole(store, userId, name),
        left = items.filter((item) => !gone.has(keyOf(item)));
      if (left.length === items.length) return;
      if (left.length) store.setItem(wholeKey(userId, name), JSON.stringify(left));
      else store.removeItem(wholeKey(userId, name));
    } catch {}
  };
  const read = (): T[] => {
    takeApart();
    return [...entries()].sort(([a, x], [b, y]) => x.order - y.order || (a < b ? -1 : 1)).map(([, { item }]) => item);
  };
  return {
    read,
    // What this tab made of the list it knew (`before`): added, changed and
    // removed entries, nothing else. An entry another tab removed meanwhile
    // (it was sent) does not come back. False: not all of `after` is stored
    // on the device, some of it only in this tab.
    write(before: T[], after: T[]): boolean {
      const was = new Map(before.map((item) => [keyOf(item), item])),
        stays = new Set(after.map(keyOf)),
        there = entries();
      const end = Math.max(Date.now(), ...[...there.values()].map((e) => e.order + 1));
      let last = 0,
        stored = true;
      for (const [i, item] of after.entries()) {
        const key = keyOf(item),
          now = there.get(key);
        if (was.has(key)) {
          if (now && (was.get(key) !== item || unstored.has(key))) stored = put(key, { ...now, item }) && stored;
        } else if (now) {
          if (unstored.has(key)) stored = put(key, now) && stored;
        } else {
          // At the end, or where `after` has it among those there are.
          const next = after.slice(i + 1).flatMap((x) => there.get(keyOf(x))?.order ?? [])[0];
          const order = next === undefined ? Math.max(end, last + 1) : (last + next) / 2;
          stored = put(key, { order, item }) && stored;
          last = order;
        }
        last = Math.max(last, now?.order ?? 0);
      }
      const gone = new Set([...was.keys()].filter((key) => !stays.has(key)));
      for (const key of gone) {
        unstored.delete(key);
        try {
          store.removeItem(key);
        } catch {}
      }
      if (gone.size) forget(gone);
      return stored;
    },
  };
}

// One list as it is stored, in its order, without changing anything.
export const listOnDevice = <N extends Name>(store: ListStore, userId: string, name: N): Lists[N][] => [
  ...whole(store, userId, name),
  ...namesOf(store, prefixOf(userId, name))
    .flatMap((key) => parse<Entry<Lists[N]>>(store.getItem(key)) ?? [])
    .filter((entry) => complete(entry.item))
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.item),
];
// Every change that waits, failed or needs a decision, whoever stored it.
export function changesOnDevice(store: ListStore, userId: string): QueuedChange[] {
  return (["queue", "failed", "conflicts"] as const).flatMap((name) => listOnDevice(store, userId, name)).map(changeOf);
}
// A stored name that belongs to these lists (for the "storage" event).
export const isListKey = (key: string | null, userId: string) => key === null || key === queueKey(userId) || key.startsWith(`${queueKey(userId)}:`);

// ---- One tab at a time ----

type Locks = Pick<LockManager, "request">;
export function tabLocks(): Locks | undefined {
  // A plain http address has none, whatever the DOM types say.
  const locks: LockManager | undefined = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks;
}
// Runs `task` once no other tab holds `name`. The browser lets go of what a
// tab held when it is gone; without locks (a plain http address) at once.
export const whenFree = async (locks: Locks | undefined, name: string, task: () => Promise<void>): Promise<void> => {
  await (locks ? locks.request(name, task) : task());
};
// The same, but not waiting for ever. A tab that hangs holds the others up
// for `patience` only: the changes go with keys of their own, so what two
// tabs send is applied once.
export async function alone(locks: Locks | undefined, name: string, task: () => Promise<void>, patience = 15_000): Promise<void> {
  if (!locks) return await task();
  const waited = new AbortController();
  const timer = setTimeout(() => waited.abort(), patience);
  let begun = false;
  try {
    await locks.request(name, { signal: waited.signal }, () => {
      begun = true;
      clearTimeout(timer);
      return task();
    });
  } catch (e) {
    clearTimeout(timer);
    if (begun) throw e;
    await task();
  }
}
