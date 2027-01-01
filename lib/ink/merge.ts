// Three-way merge of ink: what two people changed since the same saved
// state both survive. Items are compared by id (strokes are never edited in
// place without a new state of the whole item, so an item is the unit):
//
//   added by either side            → kept (theirs first, then ours)
//   deleted by one, untouched by the other → deleted
//   changed by one side             → that side's state
//   changed by both                 → ours (the later save)
//   deleted by one, changed by the other   → the changed item stays
//
// The order of items (back to front) follows theirs, our additions on top –
// unless only we changed the order (bring to front/back): then ours, with
// their additions on top.
import { emptyInk, INK_LIMITS, type InkDoc, type InkItem } from "./model";

const same = (a: InkItem | undefined, b: InkItem | undefined) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

export function mergePage(base: InkItem[], ours: InkItem[], theirs: InkItem[]): InkItem[] {
  const before = new Map(base.map((i) => [i.id, i]));
  const mine = new Map(ours.map((i) => [i.id, i]));
  const other = new Map(theirs.map((i) => [i.id, i]));
  const out: InkItem[] = [];
  for (const item of theirs) {
    const original = before.get(item.id);
    const own = mine.get(item.id);
    if (own) out.push(original && same(own, original) ? item : own);
    else if (!original || !same(item, original)) out.push(item);
  }
  for (const own of ours) {
    if (other.has(own.id)) continue;
    const original = before.get(own.id);
    if (!original || !same(own, original)) out.push(own);
  }
  // Brought to the front or back by us only: our order, their additions on top.
  if (reordered(base, ours) && !reordered(base, theirs)) {
    const rank = new Map(ours.map((i, n) => [i.id, n]));
    out.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
  }
  return out.slice(0, INK_LIMITS.itemsPerPage);
}
// Did the items both lists share change their order?
function reordered(base: InkItem[], list: InkItem[]) {
  const inList = new Set(list.map((i) => i.id));
  const a = base.map((i) => i.id).filter((id) => inList.has(id));
  const inBase = new Set(a);
  const b = list.map((i) => i.id).filter((id) => inBase.has(id));
  return a.some((id, i) => id !== b[i]);
}

// What others changed on a page (`before` → `after`), for the states undo and
// redo go back to: a step takes back the person's own change, never theirs.
// An item the person changed since keeps the state it has there.
export function remoteChange(before: InkItem[], after: InkItem[]) {
  const was = new Map(before.map((i) => [i.id, i]));
  const now = new Map(after.map((i) => [i.id, i]));
  const added = after.filter((i) => !was.has(i.id));
  return (state: InkItem[]): InkItem[] => {
    const here = new Set(state.map((i) => i.id));
    return [
      ...state.filter((i) => !was.has(i.id) || now.has(i.id)).map((i) => (i === was.get(i.id) ? now.get(i.id)! : i)),
      ...added.filter((i) => !here.has(i.id)),
    ];
  };
}

export function mergeInk(base: InkDoc, ours: InkDoc, theirs: InkDoc): InkDoc {
  const doc = emptyInk();
  const keys = new Set([...Object.keys(base.pages), ...Object.keys(ours.pages), ...Object.keys(theirs.pages)]);
  for (const key of keys) {
    const items = mergePage(base.pages[key] || [], ours.pages[key] || [], theirs.pages[key] || []);
    if (items.length) doc.pages[key] = items;
  }
  return doc;
}

// Shapes kept for saves from versions without shapes: those drop a stroke's
// `shape` field when they read it (lib/ink/model.ts cleanItem), so a stroke
// that comes back unchanged – same id, colour, width, points – gets its
// shape back from what is stored. A stroke they moved or erased stays a
// plain stroke (its new outline is what they meant).
export function keepShapes(stored: InkDoc | null | undefined, incoming: InkDoc): InkDoc {
  if (!stored) return incoming;
  let changed = false;
  const pages: InkDoc["pages"] = {};
  for (const [key, items] of Object.entries(incoming.pages)) {
    const before = new Map((stored.pages[key] || []).flatMap((i) => (i.type === "pen" && i.shape ? [[i.id, i] as const] : [])));
    if (!before.size) {
      pages[key] = items;
      continue;
    }
    pages[key] = items.map((item) => {
      const old = before.get(item.id);
      if (!old || item.type !== "pen" || item.shape || old.type !== "pen") return item;
      if (old.color !== item.color || old.width !== item.width || old.points.length !== item.points.length || old.points.some((v, i) => v !== item.points[i])) return item;
      changed = true;
      return { ...item, shape: old.shape };
    });
  }
  return changed ? { ...incoming, pages } : incoming;
}
