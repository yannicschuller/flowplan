// The items of a list laid out top to bottom (the top-level blocks of a
// document) whose box meets the band from `top` to `bottom`, as the range
// [first, last) – found by halving, a few boxes read instead of all of them
// (#1415). `box` gives null for an item that is not laid out (hidden): it
// is skipped, and a hidden item inside the range stays in it.
type Box = { top: number; bottom: number } | null;
export function windowRange(count: number, box: (index: number) => Box, top: number, bottom: number): [number, number] {
  // The first item at or after `lo` whose box answers `test` true, where
  // the answers of the laid-out items go false, …, false, true, …, true.
  const firstWhere = (test: (b: NonNullable<Box>) => boolean) => {
    let lo = 0,
      hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      let at = mid,
        b = box(at);
      while (!b && at + 1 < hi) b = box(++at);
      if (!b || test(b)) hi = mid;
      else lo = at + 1;
    }
    return lo;
  };
  const first = firstWhere((b) => b.bottom >= top);
  const last = firstWhere((b) => b.top > bottom);
  return [first, Math.max(first, last)];
}
