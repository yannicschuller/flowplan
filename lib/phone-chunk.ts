// Code only phones need (the sheets' parts, pull to refresh; #1354) is a
// chunk of its own, kept out of the desktop bundles. On a phone it is
// fetched as soon as the page loads, while it is surely online, not first
// when a menu opens: offline (a train, a tunnel) the chunk would be
// missing. If it still cannot be loaded, the fallback stands in (the menu
// without its sheet header) instead of an error.
export function phoneChunk<T>(load: () => Promise<T>, media: string, fallback: T): () => Promise<T> {
  let pending: Promise<T> | null = null;
  const get = () =>
    (pending ??= load().catch(() => {
      pending = null;
      return fallback;
    }));
  try {
    if (typeof window !== "undefined" && window.matchMedia?.(media).matches) void get();
  } catch {}
  return get;
}
