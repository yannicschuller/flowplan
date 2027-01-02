// The page list of a workspace on its way to the app. It is the largest
// part of the bootstrap – thousands of pages with some forty columns, most
// of them empty –, in the HTML of each start and in the reload after every
// change, although a change concerns one page. The app's own requests
// (components/bootstrap-request.ts) get it in two smaller forms:
// - slim: what most pages have in common once, and per page only what
//   differs;
// - a delta: the pages that changed since the list the tab has, each with
//   its place (only the id of one that is merely elsewhere), and the ids of
//   those that are gone.
// Put back together it is the same list (tests/page-list.test.ts). Used on
// the server (lib/bootstrap-pages.ts) and in the browser: nothing here
// imports the database.

type Entry = { id: string };
type Columns = Record<string, unknown>;
export type SlimPages = { base: Columns; pages: Columns[] };
export type PagesDelta = { since: string; changed: (Entry | string)[]; at: number[]; removed: string[] };

// Per column a value many pages share: the one that is left after every
// other one has struck it off once (a majority always is).
function commonValues(pages: readonly Columns[]): Columns {
  const base: Columns = {};
  if (!pages.length) return base;
  for (const key of Object.keys(pages[0])) {
    if (key === "id") continue;
    let value: unknown,
      votes = 0,
      everywhere = true;
    for (const page of pages) {
      const own = page[key];
      // A page without the column would get one.
      if (own === undefined || (own && typeof own === "object")) {
        everywhere = false;
        break;
      }
      if (!votes) [value, votes] = [own, 1];
      else votes += own === value ? 1 : -1;
    }
    if (everywhere) base[key] = value;
  }
  return base;
}
export function slimPages(pages: readonly Entry[]): SlimPages {
  const base = commonValues(pages as readonly Columns[]);
  return {
    base,
    pages: pages.map((page) => {
      const out: Columns = {};
      for (const key in page) if (!(key in base) || base[key] !== (page as Columns)[key]) out[key] = (page as Columns)[key];
      return out;
    }),
  };
}
export const wholePages = <P extends Entry>({ base, pages }: SlimPages): P[] => pages.map((page) => ({ ...base, ...page }) as unknown as P);

// The places that may stay when the others move: the longest run of rising
// numbers in `order`, as the indices into it.
function rising(order: readonly number[]): Set<number> {
  const ends: number[] = [],
    before: number[] = [];
  order.forEach((value, i) => {
    let low = 0,
      high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (order[ends[middle]] < value) low = middle + 1;
      else high = middle;
    }
    before[i] = low ? ends[low - 1] : -1;
    ends[low] = i;
  });
  const out = new Set<number>();
  for (let i = ends.length ? ends[ends.length - 1] : -1; i >= 0; i = before[i]) out.add(i);
  return out;
}
/** What changed between two lists whose unchanged pages are the same
 *  objects; null when so much is new that the list itself is no larger.
 *  Pages with the same position come in any order from PostgreSQL: some of
 *  them move without a change. */
export function pagesDelta(since: string, before: readonly Entry[], after: readonly Entry[]): PagesDelta | null {
  const was = new Map(before.map((page, i) => [page.id, i]));
  const order: number[] = [],
    ids = new Set<string>();
  for (const page of after) {
    ids.add(page.id);
    const i = was.get(page.id);
    if (i !== undefined && before[i] === page) order.push(i);
  }
  const stays = order.every((place, i) => !i || order[i - 1] < place) ? null : rising(order);
  const changed: (Entry | string)[] = [],
    at: number[] = [];
  let same = 0;
  after.forEach((page, i) => {
    const old = was.get(page.id);
    if (old !== undefined && before[old] === page) {
      if (!stays || stays.has(same++)) return;
      changed.push(page.id);
    } else changed.push(page);
    at.push(i);
  });
  if (changed.length > after.length / 2) return null;
  return { since, changed, at, removed: before.flatMap((page) => (ids.has(page.id) ? [] : [page.id])) };
}
export function mergePages<P extends Entry>(before: readonly P[], delta: PagesDelta): P[] {
  const gone = new Set(delta.removed),
    moved = new Map<string, P>();
  for (const page of delta.changed) gone.add(typeof page === "string" ? page : page.id);
  if (delta.changed.some((page) => typeof page === "string")) for (const page of before) if (gone.has(page.id)) moved.set(page.id, page);
  const kept = gone.size ? before.filter((page) => !gone.has(page.id)) : before;
  const out: P[] = [];
  let next = 0;
  delta.changed.forEach((page, i) => {
    while (out.length < delta.at[i]) out.push(kept[next++]);
    out.push(typeof page === "string" ? moved.get(page)! : (page as P));
  });
  while (next < kept.length) out.push(kept[next++]);
  return out;
}
