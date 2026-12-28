// Code only phones need (the sheets' parts, pull to refresh; #1354) is a
// chunk of its own, kept out of the first load (the JavaScript budgets,
// scripts/quality). On a phone it is fetched at the first touch, while the
// page is online, not first when a menu opens: offline (a train, a
// tunnel) the chunk would be missing then. If it still cannot be loaded, the
// place that draws it says what happens (components/view-fallback.tsx: the
// menu without its sheet header until the connection is back); the next call
// asks again.
export function phoneChunk<T>(load: () => Promise<T>, media: string): () => Promise<T> {
  let pending: Promise<T> | null = null;
  const get = () =>
    (pending ??= load().catch((error) => {
      pending = null;
      throw error;
    }));
  try {
    if (typeof window !== "undefined" && window.matchMedia?.(media).matches) {
      // Only while online: a chunk that fails offline counts as a stale
      // copy of the app (lib/stale-copy.ts); the next touch tries again.
      const touch = () => {
        if (navigator.onLine === false) return;
        window.removeEventListener("pointerdown", touch, true);
        get().catch(() => {});
      };
      window.addEventListener("pointerdown", touch, { capture: true, passive: true });
    }
  } catch {}
  return get;
}
