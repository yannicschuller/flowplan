// Chosen blocks as plain text, for apps that take no formatted text: one
// line per list item with its marker ("- ", "1. ", "[ ] "), sub-items
// indented below it, a table row per line with tabs between its cells, and
// one empty line between other blocks. The formatted copy beside it does
// not change (components/document-block-controls.tsx).
import type { Node as PMNode } from "@tiptap/pm/model";
import { blockPlainText, inlineText } from "./inline-text";

const LISTS = ["bulletList", "orderedList", "taskList"];
const ITEMS = ["listItem", "taskItem"];

const indented = (text: string, width: number) => text.replace(/\n(?!\n|$)/g, `\n${" ".repeat(width)}`);

function itemText(item: PMNode, list: PMNode | null, index: number): string {
  const marker =
    item.type.name === "taskItem"
      ? `[${item.attrs.checked ? "x" : " "}] `
      : list?.type.name === "orderedList"
        ? `${(Number(list.attrs.start) || 1) + index}. `
        : "- ";
  const lines: string[] = [];
  item.forEach((child, _offset, i) => {
    const text = blockText(child);
    if (text || i === 0) lines.push(text);
  });
  return marker + indented(lines.join("\n"), list?.type.name === "orderedList" ? marker.length : 2);
}

function rowText(row: PMNode) {
  const cells: string[] = [];
  row.forEach((cell) => cells.push(blocksText(cell).replace(/\s*\n\s*/g, " ")));
  return cells.join("\t");
}

function blockText(node: PMNode): string {
  if (node.isTextblock) return blockPlainText(node);
  if (node.isLeaf || node.type.spec.toText) return inlineText(node);
  const lines: string[] = [];
  if (LISTS.includes(node.type.name)) {
    node.forEach((item, _offset, index) => lines.push(itemText(item, node, index)));
    return lines.join("\n");
  }
  if (node.type.name === "table") {
    node.forEach((row) => lines.push(rowText(row)));
    return lines.join("\n");
  }
  // A toggle's title is an attribute.
  return [node.type.name === "toggle" ? String(node.attrs.title || "") : "", blocksText(node)].filter(Boolean).join("\n\n");
}

function blocksText(parent: PMNode) {
  const parts: string[] = [];
  parent.forEach((node) => parts.push(blockText(node)));
  return parts.filter((text) => text.trim()).join("\n\n");
}

// `blocks` are neighbours in `parent`, the first one at `index`.
export function chosenBlocksText(blocks: readonly PMNode[], parent: PMNode, index: number): string {
  const items = blocks.length > 0 && blocks.every((block) => ITEMS.includes(block.type.name));
  return items
    ? blocks.map((block, i) => itemText(block, parent, index + i)).join("\n")
    : blocks.map(blockText).filter((text) => text.trim()).join("\n\n");
}
