// Changes to a list setting as a delta instead of the whole list (#945):
// "hide these, show those again". A tab or app that sends its whole list
// writes back what it last loaded – a change made meanwhile in another tab
// or on the phone was silently undone. With a delta the server merges the
// change into the list as it is stored now. Pure: no React, no database
// (used by the browser and by the server).

export type ListDelta<T extends string> = { hide: T[]; show: T[] };

// What turns `before` into `after`: what is new in it, what went.
export function listDelta<T extends string>(before: readonly T[], after: readonly T[]): ListDelta<T> {
  return { hide: after.filter((id) => !before.includes(id)), show: before.filter((id) => !after.includes(id)) };
}
// The delta applied to the list as it is now: `show` wins over `hide` for
// an id named in both. The order of `base` is kept, new ids at the end
// (callers normalise the order).
export function applyListDelta<T extends string>(base: readonly T[], delta: { hide?: readonly T[]; show?: readonly T[] }): T[] {
  const show = new Set(delta.show ?? []);
  const out = base.filter((id) => !show.has(id));
  for (const id of delta.hide ?? []) if (!show.has(id) && !out.includes(id)) out.push(id);
  return out;
}
