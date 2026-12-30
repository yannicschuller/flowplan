// Copied text as plain text, for apps that take no formatted text: one
// line per list item with its marker ("- ", "1. ", "[ ] "), sub-items
// indented below it, a table row per line with tabs between its cells, and
// one empty line between other blocks. For chosen blocks
// (components/document-block-controls.tsx) and for a selection in the text
// (PlainTextCopy, #1949). The formatted copy beside it does not change.
import { Extension } from "@tiptap/core";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Selection } from "@tiptap/pm/state";
import { inlineText } from "./inline-text";
import { RECORD_VALUE, shownRecordValue } from "./record-value-node";

const LISTS = ["bulletList", "orderedList", "taskList"];
const ITEMS = ["listItem", "taskItem"];

// A record's property (#1885) as this person sees it; its own text is only a
// placeholder, for what goes back into the document.
const copiedText = (node: PMNode) => (node.type.name === RECORD_VALUE ? shownRecordValue(node) : inlineText(node));
const lineText = (block: PMNode) => {
  let text = "";
  block.forEach((child) => (text += copiedText(child)));
  return text;
};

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
  if (node.isTextblock) return lineText(node);
  if (node.isLeaf || node.type.spec.toText) return copiedText(node);
  const lines: string[] = [];
  if (LISTS.includes(node.type.name)) {
    node.forEach((item, _offset, index) => lines.push(itemText(item, node, index)));
    return lines.join("\n");
  }
  if (node.type.name === "table") {
    node.forEach((row) => lines.push(rowText(row)));
    return lines.join("\n");
  }
  if (node.type.name === "tableRow") return rowText(node);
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

// A list cut at its start goes on counting where the selection begins:
// "3. " stays "3. ". `node` is the one around `$from` at `depth`, cut.
function numbered(node: PMNode, $from: ResolvedPos, depth: number): PMNode {
  const first = node.firstChild;
  if (depth > $from.depth || !first || node.isTextblock) return node;
  const content = node.content.replaceChild(0, numbered(first, $from, depth + 1));
  const attrs = node.type.name === "orderedList" ? { ...node.attrs, start: (Number(node.attrs.start) || 1) + $from.index(depth) } : node.attrs;
  return node.type.create(attrs, content, node.marks);
}

// What a selection in the text says: within one paragraph, item or cell
// only its words, across several the lines above.
export function selectionText(selection: Selection): string {
  // Chosen cells (a CellSelection; its class would bring the whole table code
  // into editors without tables).
  if ("$anchorCell" in selection) {
    const rows: string[] = [];
    selection.content().content.forEach((node) => rows.push(blockText(node)));
    return rows.join("\n");
  }
  const { $from, $to } = selection;
  const depth = $from.sharedDepth($to.pos);
  const parent = $from.node(depth);
  const start = $from.start(depth);
  const cut = parent.cut($from.pos - start, $to.pos - start);
  if (parent.isTextblock) return lineText(cut);
  const blocks: PMNode[] = [];
  cut.forEach((node, _offset, i) => blocks.push(i ? node : numbered(node, $from, depth + 1)));
  return chosenBlocksText(blocks, parent, $from.index(depth));
}

// Instead of Tiptap's own (its priority is 100), which writes an empty line
// for every level a list nests and leaves the markers out.
export const PlainTextCopy = Extension.create({
  name: "plainTextCopy",
  priority: 200,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("plainTextCopy"),
        props: { clipboardTextSerializer: (_slice, view) => selectionText(view.state.selection) },
      }),
    ];
  },
});
