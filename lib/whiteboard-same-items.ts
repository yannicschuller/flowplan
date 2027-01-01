// The board's elements read anew from its document: what did not change keeps
// its object, so that the board draws only the others again. Values are
// compared as they are; those the document builds on reading (votes, stamps,
// comments) count as changed.
import type { WhiteboardItem } from "./whiteboard-model";

const same = (a: object, b: object) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && Object.is(a[key as keyof typeof a], b[key as keyof typeof b]));
};
export function keepSameItems(before: WhiteboardItem[], now: WhiteboardItem[]): WhiteboardItem[] {
  const known = new Map(before.map((item) => [item.id, item]));
  const next = now.map((item) => {
    const old = known.get(item.id);
    return old && same(old, item) ? old : item;
  });
  return next.length === before.length && next.every((item, i) => item === before[i]) ? before : next;
}
