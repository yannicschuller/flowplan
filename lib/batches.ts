// A long list for an action that takes only so many at once: one part after
// another. What fails stops it; the parts before have gone through, and the
// caller says so.
export async function inBatches<T>(items: readonly T[], size: number, run: (part: T[]) => Promise<unknown>, progress?: (done: number, total: number) => void) {
  for (let at = 0; at < items.length; at += size) {
    await run(items.slice(at, at + size));
    progress?.(Math.min(at + size, items.length), items.length);
  }
}
