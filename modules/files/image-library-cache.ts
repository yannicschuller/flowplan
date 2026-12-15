// The image library's answers (modules/files/image-library.ts), the same for
// everyone: kept per provider, query and page for the provider's time
// (Pexels 10 minutes, Openverse an hour, Pixabay the 24 hours its terms ask
// for), at most 500 of them. Cut out so saving a key
// (modules/files/image-library-key.ts) can drop them without loading the
// search and import machinery.
const cache = new Map<string, { until: number; value: unknown }>();
const CACHE_ENTRIES = 500;
export async function cached<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value as T;
  const value = await load();
  if (ms > 0) {
    cache.delete(key);
    cache.set(key, { until: Date.now() + ms, value });
    // The expired first, then the oldest.
    if (cache.size > CACHE_ENTRIES) for (const [k, v] of cache) if (v.until <= Date.now() || cache.size > CACHE_ENTRIES) cache.delete(k);
  }
  return value;
}
export function forgetCached(key: string) {
  cache.delete(key);
}
export function clearImageLibraryCache() {
  cache.clear();
}
