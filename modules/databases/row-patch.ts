// A change of some properties of a record against a version that is no
// longer current (#104): it still applies when none of the properties it
// changes was changed since – the values the person saw (`base`) are the
// stored ones. Then the newer version only holds other properties (their own
// previous save, a colleague's edit of another property) and nothing is
// overwritten. A property changed meanwhile stays a conflict.
// Shared by the server (modules/api/api.ts) and the browser; no Node APIs here.

import { z } from "zod";
import type { Row } from "@/modules/shared/types";
import type { CommandRunner } from "@/modules/platform/command-runner";

const empty = (v: Row["cells"][string]) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

// Key order does not matter for objects (date ranges and similar values).
function canonical(v: Row["cells"][string]): Row["cells"][string] {
  if (Array.isArray(v)) return v.map(canonical);
  if (z.util.isObject(v))
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, canonical(v[k])]),
    );
  return v;
}
export function sameCell(a: Row["cells"][string], b: Row["cells"][string]) {
  if (empty(a) && empty(b)) return true;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

// True when every changed property still has the value the change was made
// on. Without a base for each of them it is a conflict.
export function patchStillApplies(
  stored: Row["cells"],
  base: Parameters<CommandRunner>[1]["base"],
  patch: Row["cells"],
) {
  if (!z.util.isObject(base)) return false;
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every((k) => Object.hasOwn(base, k) && sameCell(stored[k], base[k]));
}

// The base of a change: the values of its properties as the person saw them.
export function patchBase(cells: Row["cells"] | undefined, patch: Row["cells"]) {
  return Object.fromEntries(Object.keys(patch).map((k) => [k, cells?.[k] ?? null]));
}
