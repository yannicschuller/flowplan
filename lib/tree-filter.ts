// The page tree while it is filtered: the pages that match, in the order the
// tree shows them, with every page above them. Only so many at once – one
// letter matches almost every page of a large workspace, and a row with its
// menu, drag and add button for each of thousands keeps the browser busy.
export const TREE_FILTER_STEP = 200;

export type TreeFilter = {
  // What the tree shows: the matches and the pages above them.
  shown: Set<string>;
  // The matches among them, from the top down.
  found: string[];
  // All matches, also the ones left out.
  total: number;
};

export function filterTree<P extends { id: string }>(roots: Iterable<P>, below: (page: P) => readonly P[], matches: (page: P) => boolean, limit: number): TreeFilter {
  const shown = new Set<string>(),
    found: string[] = [],
    seen = new Set<string>(),
    path: string[] = [];
  let total = 0;
  const visit = (page: P) => {
    if (seen.has(page.id)) return;
    seen.add(page.id);
    path.push(page.id);
    if (matches(page) && ++total <= limit) {
      found.push(page.id);
      for (const id of path) shown.add(id);
    }
    for (const child of below(page)) visit(child);
    path.pop();
  };
  for (const root of roots) visit(root);
  return { shown, found, total };
}
