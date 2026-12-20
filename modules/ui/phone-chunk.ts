// Code only phones need (the sheets' parts, pull to refresh; #1354) is a
// chunk of its own, kept out of the first load (the JavaScript budgets,
// scripts/quality). On a phone it is fetched at the first touch, while the
// page is online, not first when a menu opens: offline (a train, a
// tunnel) the chunk would be missing then. If it still cannot be loaded,
// the fallback stands in (the menu without its sheet header) instead of an
// error.
export function phoneChunk<T>(load: () => Promise<T>, media: string, fallback: T): () => Promise<T> {
  let pending: Promise<T> | null = null;
  const get = () =>
    (pending ??= load().catch(() => {
      pending = null;
      return fallback;
    }));
  try {
    if (typeof window !== "undefined" && window.matchMedia?.(media).matches) {
      // Only while online: a chunk that fails offline counts as a stale
      // copy of the app (modules/platform/stale-copy.ts); the next touch tries again.
      const touch = () => {
        if (navigator.onLine === false) return;
        window.removeEventListener("pointerdown", touch, true);
        get().catch(reportError);
      };
      window.addEventListener("pointerdown", touch, { capture: true, passive: true });
    }
  } catch {}
  return get;
}
