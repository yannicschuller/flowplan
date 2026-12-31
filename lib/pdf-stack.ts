// A PDF block with all its pages (#2001, components/pdf-pages.tsx): what of
// it shows and what is drawn. Pure.

// This many pages at first; a longer file shows the rest on request.
export const PDF_PAGES_FIRST = 10;

// The pages near the visible area after the observer's `entries`; the same
// set when nothing changed.
export function nearPages(before: ReadonlySet<number>, entries: { page: number; near: boolean }[]): ReadonlySet<number> {
  if (entries.every((e) => before.has(e.page) === e.near)) return before;
  const next = new Set(before);
  for (const { page, near } of entries)
    if (near) next.add(page);
    else next.delete(page);
  return next;
}
