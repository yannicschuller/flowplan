// The whiteboard for screen readers and the keyboard: what an element is
// called, where it belongs, and the order in which Ctrl/⌘ + arrow keys go
// through the elements (components/whiteboard/whiteboard.tsx).
import { readingOrder } from "./whiteboard-frames";
import { isMindLine, isMindRoot, isMindTopic } from "./whiteboard-mind-kind";
import { guestLabel } from "./guest-name";
import { nextMenuIndex } from "./menu-keys";
import { connectorPoint, itemText, type WhiteboardItem } from "./whiteboard-model";
import { boardEmbed } from "./whiteboard-embeds";

type T = (de: string, en: string) => string;
type Items = ReadonlyMap<string, WhiteboardItem>;
const short = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 80 ? `${line.slice(0, 78)}…` : line;
};

// Who wrote a message or presents, in the reader's language when the board
// has no name for them: it holds none then, or the German word that was
// stored in its place before 0.18.0.
const given = (name: string | undefined, before: string) => (name && name !== before ? name : "");
export const givenAuthor = (name: string | undefined) => given(name, "Unbekannt");
export const messageAuthor = (t: T, name: string | undefined) => guestLabel(t, givenAuthor(name)) || t("Unbekannt", "Unknown");
export const presenterName = (t: T, name: string | undefined) => given(name, "Jemand") || t("Jemand", "Someone");

export function itemKind(t: T, item: WhiteboardItem): string {
  switch (item.type) {
    case "sticky":
      return t("Notizzettel", "Sticky note");
    case "text":
      return t("Text", "Text");
    case "shape":
      return t("Form", "Shape");
    case "connector":
      return item.cable ? t("Kabel", "Cable") : t("Verbindungslinie", "Connector");
    case "pen":
      return t("Zeichnung", "Drawing");
    case "image":
      return t("Bild", "Image");
    case "frame":
      return t("Rahmen", "Frame");
    case "card":
      return item.rowId ? t("Eintrag", "Record") : t("Seite", "Page");
    case "emoji":
      return t("Emoji", "Emoji");
    case "comment":
      return t("Kommentar", "Comment||noun");
    case "table":
      return t("Tabelle", "Table");
    case "timeline":
      return t("Zeitleiste", "Timeline");
    case "embed":
      return item.flowlet ? "Flowlet" : boardEmbed(item)?.kind === "pdf" ? "PDF" : t("Einbettung", "Embed||noun");
    case "rack":
      return t("Rack", "Rack");
    case "device":
      return t("Gerät", "Device");
  }
}

// `card`: the title of the page or record of a card, which the element does
// not hold itself.
export function itemName(t: T, item: WhiteboardItem, byId: Items, card: (item: WhiteboardItem) => string = () => ""): string {
  const kind = itemKind(t, item);
  if (item.type === "comment") {
    const [first, ...replies] = item.messages || [];
    if (!first) return kind;
    const author = messageAuthor(t, first.name);
    const by = t(`Kommentar von ${author}`, `Comment by ${author}`);
    const count = replies.length === 1 ? t("1 Antwort", "1 reply") : replies.length ? t(`${replies.length} Antworten`, `${replies.length} replies`) : "";
    return [by, count, item.resolved ? t("Erledigt", "Resolved") : ""].filter(Boolean).join(", ");
  }
  if (item.covered) return `${kind}: ${t("Verdeckt", "Hidden")}`;
  const text = short(item.type === "card" ? card(item) : itemText(item));
  const name = text ? `${kind}: ${text}` : kind;
  if (item.type !== "connector") return name;
  const end = (id: string | undefined) => {
    const target = id ? byId.get(id) : undefined;
    if (!target || target.type === "connector") return "";
    return target.covered ? itemKind(t, target) : short(target.type === "card" ? card(target) : itemText(target)) || itemKind(t, target);
  };
  const from = end(item.from?.id),
    to = end(item.to?.id);
  return [name, from && t(`von „${from}“`, `from “${from}”||line`), to && t(`zu „${to}“`, `to “${to}”||line`)].filter(Boolean).join(" ");
}

// The point that places an element in the order and in a frame: its corner,
// and for a line where it starts.
const at = (item: WhiteboardItem, byId: Items) =>
  item.type === "connector" ? { ...connectorPoint(item.from, byId as Map<string, WhiteboardItem>), w: 0, h: 0 } : item;
// The smallest frame around the middle of an element.
function frameOf(item: WhiteboardItem, frames: WhiteboardItem[], byId: Items): WhiteboardItem | undefined {
  const box = at(item, byId);
  const x = box.x + box.w / 2,
    y = box.y + box.h / 2;
  const size = item.type === "frame" ? item.w * item.h : 0;
  let best: WhiteboardItem | undefined;
  for (const f of frames)
    if (f.w * f.h > size && x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h && (!best || f.w * f.h < best.w * best.h)) best = f;
  return best;
}

export function itemFrame(t: T, item: WhiteboardItem, items: readonly WhiteboardItem[], byId: Items): string {
  const frame = frameOf(item, items.filter((i) => i.type === "frame"), byId);
  const title = frame && (short(itemText(frame)) || itemKind(t, frame));
  return title ? t(`im Rahmen „${title}“`, `in frame “${title}”`) : "";
}
// Where an element belongs: its frame, and how many lines lead to it.
export function itemPlace(t: T, item: WhiteboardItem, items: readonly WhiteboardItem[], byId: Items): string {
  const lines = items.filter((i) => i.type === "connector" && !isMindLine(i) && (i.from?.id === item.id || i.to?.id === item.id)).length;
  return [
    itemFrame(t, item, items, byId),
    lines === 1 ? t("1 Verbindung", "1 connection") : lines ? t(`${lines} Verbindungen`, `${lines} connections`) : "",
    item.locked && t("gesperrt", "locked"),
  ]
    .filter(Boolean)
    .join(", ");
}

// The elements from top to bottom and left to right, each frame followed by
// what lies in it. Pen strokes are left out (handwriting is hundreds of
// them), and a mind map counts once: arrow keys go through its topics.
export function readerOrder(items: readonly WhiteboardItem[], byId: Items): string[] {
  const listed = items.filter((i) => i.type !== "pen" && !isMindLine(i) && (!isMindTopic(i) || isMindRoot(i)));
  const frames = listed.filter((i) => i.type === "frame");
  const inside = new Map<string | undefined, { id: string; x: number; y: number }[]>();
  for (const item of listed) {
    const frame = frameOf(item, frames, byId)?.id;
    const { x, y } = at(item, byId);
    const list = inside.get(frame);
    if (list) list.push({ id: item.id, x, y });
    else inside.set(frame, [{ id: item.id, x, y }]);
  }
  const out: string[] = [];
  const add = (frame: string | undefined) => {
    for (const { id } of readingOrder(inside.get(frame) || [])) {
      out.push(id);
      if (inside.has(id)) add(id);
    }
  };
  add(undefined);
  return out;
}

// The element a key goes to from the selected one (none: the first, or the
// last going back); null when it is no such key or the board is empty.
export function nextItem(key: string, selected: WhiteboardItem | undefined, items: readonly WhiteboardItem[], byId: Items): string | null {
  const order = readerOrder(items, byId);
  const from = isMindTopic(selected) ? selected?.mindMap : selected?.id;
  const next = nextMenuIndex(key, from ? order.indexOf(from) : -1, order.length, "both");
  return next === null ? null : order[next];
}
