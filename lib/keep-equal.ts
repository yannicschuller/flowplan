// A reloaded answer takes over the objects the app already has where
// nothing in them changed: the workspace's bootstrap is parsed anew each
// time, and with new objects for every page each row of the sidebar's tree
// rendered again although one page had changed (components/page-tree-row.tsx
// is memoized). JSON only (no dates, maps or functions).

type WithId = { id?: unknown } | null | undefined;
const idOf = (value: unknown) => {
  const id = value && typeof value === "object" ? (value as WithId)!.id : undefined;
  return typeof id === "string" ? id : undefined;
};

// Without building anything: nearly every entry of a list is unchanged.
function isEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>;
  let count = 0;
  for (const key in y) {
    if (x[key] !== y[key] && !isEqual(x[key], y[key])) return false;
    if (x[key] === undefined && !(key in x)) return false;
    count++;
  }
  return count === Object.keys(x).length;
}

/** `next`, with every part equal to the one in `before` replaced by it (the
 *  entries of a list are found by their id, wherever they moved); `before`
 *  itself when everything is equal. Neither is changed. */
export function keepEqual<T>(before: unknown, next: T): T {
  if (before === next || !before || !next || typeof before !== "object" || typeof next !== "object") return next;
  if (Array.isArray(next)) {
    if (!Array.isArray(before)) return next;
    let byId: Map<string, unknown> | undefined;
    let same = before.length === next.length;
    const out = next.map((item, i) => {
      const id = idOf(item);
      let old = before[i];
      if (id !== undefined && idOf(old) !== id) {
        byId ??= new Map(before.flatMap((entry) => (idOf(entry) === undefined ? [] : [[idOf(entry)!, entry] as const])));
        old = byId.get(id);
      }
      const kept = keepEqual(old, item);
      if (kept !== before[i]) same = false;
      return kept;
    });
    return same ? (before as T) : (out as T);
  }
  if (isEqual(before, next)) return before as T;
  if (Array.isArray(before)) return next;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) out[key] = keepEqual((before as Record<string, unknown>)[key], value);
  return out as T;
}

// What a bootstrap answer became, so the same answer again (a 304 hands out
// the object of the last one, components/ui.tsx apiIfChanged) is the same
// state again, and nothing renders.
const taken = new WeakMap<object, object>();
// The lists many rows and menus are drawn from. Only these: a setting of
// the person that comes again from the server takes the place of one that
// was shown in advance but not saved (the …FromServer effects).
const LISTS = ["pages", "spaces", "members", "recordParents"] as const;

/** The bootstrap's answer as the app's next state. A new answer is a new
 *  object even when it says the same: the start page and an open collection
 *  ask for their own lists again with it. */
export function keepEqualLists<T extends { [K in (typeof LISTS)[number]]?: unknown }>(before: T, answer: T): T {
  const known = taken.get(answer) as T | undefined;
  if (known) return known;
  const next = { ...answer };
  for (const key of LISTS) if (key in next) next[key] = keepEqual(before[key], next[key]);
  taken.set(answer, next);
  return next;
}
