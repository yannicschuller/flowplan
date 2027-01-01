// "Größe …", "Start …" and "Ende …" of an element on the board (#2026),
// free of React: which of them it has, and what to store for the values
// chosen in their dialogs. Everything ends up as after dragging the
// element's handles (components/whiteboard/whiteboard.tsx).
import { facingSide, sideMidpoint } from "./whiteboard-connect";
import { connectorGeometry } from "./whiteboard-geometry";
import { isMindRoot, isMindTopic } from "./whiteboard-mind-kind";
import { connectorPoint, endAnchor, type ConnectorEnd, type WhiteboardItem } from "./whiteboard-model";
import { itemName, readerOrder } from "./whiteboard-reader";
import { textFitOf } from "./whiteboard-text-fit";
import { clampResize } from "./whiteboard-tools";
import { rotationOf } from "./whiteboard-turned";

export type ElementEntry = "size" | "from" | "to";
type Box = { x: number; y: number; w: number; h: number };
type Size = { w?: number; h?: number; rotation?: number };
type Items = Map<string, WhiteboardItem>;

// Notes, pictures and emojis have corner handles only and keep their
// proportions.
export const keepsRatio = (item: Pick<WhiteboardItem, "type">) => item.type === "sticky" || item.type === "image" || item.type === "emoji";

// The entries of an element: those of its handles. Racks and devices have
// theirs in whole units in their details.
export function elementEntries(item: WhiteboardItem | null | undefined): ElementEntry[] {
  if (!item || item.locked || isMindTopic(item) || ["pen", "comment", "rack", "device"].includes(item.type)) return [];
  return item.type === "connector" ? ["from", "to"] : ["size"];
}

// The fields of "Größe …". A frame is never turned, a collapsed one only
// changes its width; the height of a text grows with it.
export function sizeFields(item: WhiteboardItem, folded = false): Size {
  const ownHeight = folded || (item.type === "text" && textFitOf(item) === "grow");
  return { w: item.w, ...(ownHeight ? {} : { h: item.h }), ...(item.type === "frame" ? {} : { rotation: rotationOf(item) }) };
}

// Moved so that its middle is where the middle of `origin` was.
export const aroundMiddle = (origin: Box, box: Pick<Box, "w" | "h">) => ({ x: Math.round(origin.x + (origin.w - box.w) / 2), y: Math.round(origin.y + (origin.h - box.h) / 2) });

// The new size as dragged at the bottom right corner: the top left one
// stays. A turned element keeps its middle instead.
export function sizePatch(item: WhiteboardItem, changed: Size): Partial<WhiteboardItem> {
  const patch: Partial<WhiteboardItem> = changed.rotation === undefined ? {} : { rotation: changed.rotation };
  if (changed.w === undefined && changed.h === undefined) return patch;
  const box = clampResize(item, "se", { x: item.x, y: item.y, w: changed.w ?? item.w, h: changed.h ?? item.h });
  if (changed.w !== undefined) patch.w = box.w;
  if (changed.h !== undefined) patch.h = box.h;
  return rotationOf(item) || patch.rotation ? { ...patch, ...aroundMiddle(item, { ...item, ...patch }) } : patch;
}

// The elements an end can be attached to, by the names and in the order the
// board reads them out, with the topics after their mind map's root. Not
// the lines and drawings (no end attaches to them) and not the element at
// the other end: a line from an element to itself cannot be seen.
export function endChoices(
  t: (de: string, en: string) => string,
  connector: WhiteboardItem,
  end: "from" | "to",
  items: readonly WhiteboardItem[],
  byId: Items,
  card?: (item: WhiteboardItem) => string,
): { id: string; name: string }[] {
  const now = connector[end]?.id,
    other = connector[end === "from" ? "to" : "from"]?.id;
  return readerOrder(items, byId)
    .flatMap((id) => (isMindRoot(byId.get(id)) ? [id, ...items.filter((i) => i.id !== id && isMindTopic(i) && i.mindMap === id).map((i) => i.id)] : [id]))
    .map((id) => byId.get(id)!)
    .filter((i) => i.type !== "connector" && (i.id !== other || i.id === now))
    .map((i) => ({ id: i.id, name: itemName(t, i, byId, card) }));
}

// The end attached to `target` (null: to nothing, it stays where it is
// drawn). An end fixed to a side is fixed again, on the side facing the
// other end; a floating one floats.
export function endPatch(connector: WhiteboardItem, end: "from" | "to", target: string | null, byId: Items): Partial<WhiteboardItem> {
  const drawn = (line: WhiteboardItem) => {
    const at = connectorGeometry(line, byId)[end === "from" ? "a" : "b"];
    return { x: Math.round(at.x), y: Math.round(at.y) };
  };
  const item = target ? byId.get(target) : undefined;
  if (!item) return target ? {} : { [end]: drawn(connector) };
  const next: ConnectorEnd = {
    id: item.id,
    x: 0,
    y: 0,
    ...(endAnchor(connector[end]) ? { anchor: sideMidpoint(facingSide(item, connectorPoint(connector[end === "from" ? "to" : "from"], byId))) } : {}),
  };
  return { [end]: { ...next, ...drawn({ ...connector, [end]: next }) } };
}
