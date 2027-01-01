// A change of some properties of a record against a version that is no
// longer current (#104): it still applies when none of the properties it
// changes was changed since – the values the person saw (`base`) are the
// stored ones. Then the newer version only holds other properties (their own
// previous save, a colleague's edit of another property) and nothing is
// overwritten. A property changed meanwhile stays a conflict.
// Shared by the server (lib/api.ts) and the browser; no Node APIs here.

const empty = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

// Key order does not matter for objects (date ranges and similar values).
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  return v;
}
export function sameCell(a: unknown, b: unknown) {
  if (empty(a) && empty(b)) return true;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

// True when every changed property still has the value the change was made
// on. Without a base for each of them it is a conflict.
export function patchStillApplies(
  stored: Record<string, unknown>,
  base: unknown,
  patch: Record<string, unknown>,
) {
  if (!base || typeof base !== "object" || Array.isArray(base)) return false;
  const seen = base as Record<string, unknown>;
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every((k) => Object.hasOwn(seen, k) && sameCell(stored[k], seen[k]));
}

// The base of a change: the values of its properties as the person saw them.
export function patchBase(cells: Record<string, unknown> | undefined, patch: Record<string, unknown>) {
  return Object.fromEntries(Object.keys(patch).map((k) => [k, cells?.[k] ?? null]));
}

// The changed properties that somebody else changed as well since `base`:
// which value counts is asked (components/database-view.tsx). The same text
// without its spaces around it – as the server stores it – is no change.
const trimmed = (v: unknown) => (typeof v === "string" ? v.trim() : v);
export function changedMeanwhile(now: Record<string, unknown>, base: Record<string, unknown>, patch: Record<string, unknown>) {
  const same = (a: unknown, b: unknown) => sameCell(trimmed(a), trimmed(b));
  return Object.keys(patch).filter((k) => !same(now[k], base[k]) && !same(now[k], patch[k]));
}

// The date dialogs of the timeline and the calendar save both dates at
// once, with the newest version known of the record (lib/row-queue.ts). Were
// the dates changed while the dialog was open? Then it says so before its
// draft replaces them.
export const datesChanged = (now: Record<string, unknown>, opened: Record<string, unknown>, dates: ({ id: string } | undefined)[]) =>
  dates.some((f) => f && !sameCell(now[f.id], opened[f.id]));
