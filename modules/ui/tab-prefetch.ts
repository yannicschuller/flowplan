// Answers asked for ahead of time: a sidebar tab the pointer rests on or
// the keyboard reaches (modules/app-shell/ui/sidebar-tab-preload.ts) asks for its
// panel's data then, not first when it is chosen and its code has loaded.
// The panel that mounts takes the answer (or the request still on its way:
// nothing is asked twice); one not taken within `maxAge` is dropped, so a
// list never shows data older than that. Taken once: a later reload of the
// panel asks the server again.
export type PrefetchCache = {
  // Starts `load` unless a fresh answer for `key` is there or on its way.
  prefetch<T>(key: string, load: () => Promise<T>): Promise<T>;
  // The fresh answer (or request) for `key`, removed from the cache; null
  // when there is none or it is too old.
  take<T>(key: string): Promise<T> | null;
  // Whether a fresh one waits.
  has(key: string): boolean;
  clear(): void;
};

export function createPrefetchCache({ maxAge = 15_000, max = 16, now = Date.now }: { maxAge?: number; max?: number; now?: () => number } = {}): PrefetchCache {
  const entries = new Map<string, { at: number; answer: Promise<unknown> }>();
  const fresh = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return null;
    if (now() - entry.at > maxAge) {
      entries.delete(key);
      return null;
    }
    return entry;
  };
  return {
    prefetch<T>(key: string, load: () => Promise<T>) {
      const known = fresh(key);
      if (known) return known.answer as Promise<T>;
      let answer: Promise<T>;
      try {
        answer = load();
      } catch (e) {
        answer = Promise.reject(e);
      }
      const entry = { at: now(), answer };
      entries.set(key, entry);
      // A failed request is not kept: the panel asks again itself.
      answer.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      // The oldest go first.
      for (const old of entries.keys()) {
        if (entries.size <= max) break;
        entries.delete(old);
      }
      return answer;
    },
    take<T>(key: string) {
      const known = fresh(key);
      if (!known) return null;
      entries.delete(key);
      return known.answer as Promise<T>;
    },
    has: (key: string) => !!fresh(key),
    clear: () => entries.clear(),
  };
}

// The app's one cache (the sidebar's tabs).
export const tabPrefetch = createPrefetchCache();

// The answer asked for ahead if there is a fresh one, else `load`; a
// prefetch that failed is asked again.
export function prefetchedOr<T>(key: string, load: () => Promise<T>, cache: PrefetchCache = tabPrefetch): Promise<T> {
  const ahead = cache.take<T>(key);
  return ahead ? ahead.catch(() => load()) : load();
}
