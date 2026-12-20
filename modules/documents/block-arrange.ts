// Moving blocks on a phone (#1315): "Blöcke anordnen" (modules/documents/ui/
// block-arrange.tsx) shows each block of the page's top level as one row,
// "Verschieben nach …" in the block menu lists the places between them.
// The arithmetic without the DOM (tests/block-arrange.test.ts).
import type { Node } from "@tiptap/pm/model";

/** Dispatched on the editor's element: "Blöcke anordnen" from the page's menu. */
export const ARRANGE_BLOCKS_EVENT = "flowplan:arrange-blocks";

/** A block on the page's top level, as the rows know it. */
export type ArrangeBlock = { pos: number; end: number };

/** An empty paragraph: no row of its own worth a place in the picker. */
export function isBlankParagraph(node: Node) {
  return node.type.name === "paragraph" && !node.textContent.trim() && !node.childCount;
}

/**
 * One line of a block's text for its row: the words of all its text blocks
 * (a list's items, a table's cells) separated by spaces, a toggle and a
 * meeting by their title, tabs by theirs; at most `max` characters, cut
 * with "…". Empty for blocks without text (an image, a divider): the row
 * shows the kind of block instead.
 */
export function blockPreview(node: Node, max = 80): string {
  const name = node.type.name;
  const own =
    (["toggle", "meeting"].includes(name) && node.attrs.title) ||
    (name === "tabs" &&
      Array.from({ length: node.childCount }, (_, i) => node.child(i).attrs.title)
        .filter(Boolean)
        .join(" · ")) ||
    "";
  const text = String(own || (node.content.size ? node.textBetween(0, node.content.size, " ", " ") : "") || node.attrs.title || node.attrs.alt || "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…` : text;
}

/**
 * Where the block at `from` (its index among `blocks`) lands when dropped
 * into gap `gap` (0: above the first block, blocks.length: below the last):
 * the document position for changeBlocks(…, "move", target), or null where
 * it would stay in place (the gaps right above and below itself).
 */
export function arrangeTarget(blocks: ArrangeBlock[], from: number, gap: number): number | null {
  if (from < 0 || from >= blocks.length || gap < 0 || gap > blocks.length) return null;
  if (gap === from || gap === from + 1) return null;
  return gap === blocks.length ? blocks[blocks.length - 1].end : blocks[gap].pos;
}

/**
 * The gap a dragged row is over: how many of the other rows (window
 * coordinates, in order, without the dragged one) have their middle above
 * `y` – mapped back to the gaps of the whole list with the dragged row at
 * `from`.
 */
export function arrangeGap(rows: { top: number; bottom: number }[], from: number, y: number): number {
  let gap = 0;
  rows.forEach((row, index) => {
    if (index === from) return;
    if ((row.top + row.bottom) / 2 < y) gap = index + 1;
  });
  return gap;
}

/** The gap one step up or down from the block at `from` (↑/↓ on a row), or null at the ends. */
export function arrangeStep(count: number, from: number, direction: -1 | 1): number | null {
  if (direction < 0) return from > 0 ? from - 1 : null;
  return from < count - 1 ? from + 2 : null;
}
