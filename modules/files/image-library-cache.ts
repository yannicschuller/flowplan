// The image library's answers (modules/files/image-library.ts), the same for
// everyone: kept per provider, query and page for the provider's time
// (Pexels 10 minutes, Openverse an hour, Pixabay the 24 hours its terms ask
// for), at most 500 of them. Cut out so saving a key
// (modules/files/image-library-key.ts) can drop them without loading the
// search and import machinery.
import type { ProviderList, ProviderPhoto } from "./image-provider";

type Answer = ProviderList | ProviderPhoto | null;
const cache = new Map<string, { until: number; value: Answer }>();
const CACHE_ENTRIES = 500;
export async function cached<T extends Answer>(key: string, ms: number, matches: (value: Answer) => value is T, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now() && matches(hit.value)) return hit.value;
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
