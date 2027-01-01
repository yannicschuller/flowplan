// The arithmetic of a table or timeline that draws only the rows near the visible part
// (#1417, components/virtual-rows.tsx): where each row starts, which rows
// lie in a stretch of the list, and the runs of rows to draw (the window
// plus rows kept for another reason: focused, edited, open).

/** Tops of the rows: `offsets[i]` is where row i starts, `offsets[count]` the height of the whole list. */
export function rowOffsets(count: number, heightAt: (index: number) => number) {
  const offsets = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + heightAt(i);
  return offsets;
}

/** The last row starting at or above `y` (0 above the list). */
function rowAt(offsets: Float64Array, y: number) {
  let low = 0,
    high = offsets.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (offsets[mid] <= y) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * The rows that reach into [from, to) (list coordinates), as [start, end).
 * The start is even, so stripes (`nth-child(even of …)`) keep their colour
 * while the window moves. Empty (start = end) when the stretch misses the
 * list.
 */
export function rowRange(offsets: Float64Array, from: number, to: number): { start: number; end: number } {
  const count = offsets.length - 1;
  if (count <= 0 || to <= 0 || from >= offsets[count] || to <= from) return { start: 0, end: 0 };
  let start = Math.min(count - 1, rowAt(offsets, Math.max(0, from)));
  start -= start % 2;
  // Rows starting before `to`.
  const last = rowAt(offsets, to);
  const end = Math.min(count, offsets[last] < to ? last + 1 : last);
  return { start, end: Math.max(start, end) };
}

/**
 * The runs of rows to draw: the window [start, end) and the kept rows,
 * sorted and merged, each as [from, to). Each run is of whole pairs, so a
 * kept row above the window does not turn its stripes around.
 */
export function rowRuns(start: number, end: number, kept: number[], count: number): [number, number][] {
  const runs: [number, number][] = [];
  const add = (from: number, to: number) => {
    from = Math.max(0, from - (from % 2));
    to = Math.min(count, to + (to % 2));
    if (to > from) runs.push([from, to]);
  };
  add(start, end);
  for (const i of kept) add(i, i + 1);
  runs.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && run[0] <= last[1]) last[1] = Math.max(last[1], run[1]);
    else merged.push([run[0], run[1]]);
  }
  return merged;
}

/**
 * A timeline's links that have an end among the lines [start, end) or pass
 * them by on their way between two others.
 */
export function linksPassing<L extends { from: string; to: string }>(links: L[], index: ReadonlyMap<string, number>, start: number, end: number): L[] {
  return links.filter((link) => {
    const a = index.get(link.from),
      b = index.get(link.to);
    return a !== undefined && b !== undefined && Math.min(a, b) < end && Math.max(a, b) >= start;
  });
}
