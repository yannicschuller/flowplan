// The text of a board's element is one value: when two people write it at
// once, one of the two stays (Yjs decides, the same for everybody). This
// notices when it was this person's text that went – not when somebody who
// had seen it changed it afterwards. Told by components/replaced-draft.ts.
import * as Y from "yjs";

type Entries = { _map: Map<string, Y.Item> };
const entryOf = (item: Y.Map<unknown>, key: string) => (item as unknown as Entries)._map.get(key);
// Whether `entry` was written by somebody who had the one with this id: each
// new value names the one it took the place of (Yjs `origin`).
function builtOn(doc: Y.Doc, entry: Y.Item, id: Y.ID) {
  for (let origin = entry.origin; origin; ) {
    if (origin.client === id.client && origin.clock >= id.clock) return true;
    const before = Y.getItem(doc.store, origin) as Y.Item | Y.GC;
    if (!(before instanceof Y.Item)) return true;
    origin = before.origin;
  }
  return false;
}

// `lost` gets the element and this person's text; `replaced` every text
// somebody else changed, for a field that is open on it.
export function watchTexts(items: Y.Map<Y.Map<unknown>>, on: { lost: (text: string, element: string) => void; replaced?: (element: string, text: string) => void }) {
  const mine = new Map<string, { id: Y.ID; text: string }>();
  const observe = (events: Y.YEvent<Y.AbstractType<unknown>>[], transaction: Y.Transaction) => {
    for (const event of events) {
      const item = event.target;
      if (!(event instanceof Y.YMapEvent) || !event.keysChanged.has("text") || item.parent !== items) continue;
      const element = event.path[0] as string,
        entry = entryOf(item as Y.Map<unknown>, "text"),
        text = (item as Y.Map<unknown>).get("text");
      if (transaction.local) {
        if (entry && typeof text === "string") mine.set(element, { id: entry.id, text });
        continue;
      }
      const own = mine.get(element);
      // Their change came, and mine stays (they are told).
      if (own && entry && Y.compareIDs(entry.id, own.id)) continue;
      mine.delete(element);
      const now = typeof text === "string" ? text : "";
      if (own && entry && own.text !== now && !builtOn(transaction.doc, entry, own.id)) on.lost(own.text, element);
      on.replaced?.(element, now);
    }
  };
  items.observeDeep(observe);
  return () => items.unobserveDeep(observe);
}
