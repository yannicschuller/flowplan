// A whole list moved in from the left margin: Tab on a
// list or task item that cannot nest under an item before it (the first
// item, a list of one item, a selection from the first item on) indents the
// list as a block, by the same step as an indented paragraph; Shift+Tab on
// an item of an indented list moves the list back out before any item lifts
// out of it. Items that can nest keep nesting (sinkListItem). Only lists at
// block level take an indent: a list inside a list item is a level of its
// outer list, one in a table cell keeps the cell's place (as paragraphs
// there drop theirs, lib/document-schema.ts `Indent`).
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { sinkListItem } from "@tiptap/pm/schema-list";

export const MAX_INDENT = 8;
export const LISTS = ["bulletList", "orderedList", "taskList"];
const ITEMS = ["listItem", "taskItem"];
const CELLS = ["tableCell", "tableHeader"];
// Where a block drops its own indent: lists and tasks nest instead, tables
// keep their cells' place.
export const NO_INDENT_IN = [...ITEMS, ...CELLS];

// Whether `node` is a list that can carry an indent inside `parent`.
export function indentableList(node: PMNode, parent: PMNode | null) {
  return LISTS.includes(node.type.name) && !(parent && NO_INDENT_IN.includes(parent.type.name));
}

// The indent attribute as a whole number within 0…MAX_INDENT.
export const indentOf = (node: PMNode) => Math.min(MAX_INDENT, Math.max(0, Number(node.attrs.indent) || 0));

// Tab (`out` false) or Shift+Tab (`out` true) with the caret in a list or
// task item: the transaction that indents or outdents the item's whole list,
// the selection kept; null where the list's own Tab decides (the item nests
// under the one before, a nested item lifts a level, a list at the left
// edge lifts its item out into text) or nothing moves.
export function shiftList(state: EditorState, out: boolean): Transaction | null {
  const { $from } = state.selection;
  // Code in an item keeps its own Tab (two spaces).
  if (!$from.parent.isTextblock || $from.parent.type.name === "codeBlock") return null;
  let itemDepth = -1;
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if (CELLS.includes(name)) return null;
    if (ITEMS.includes(name)) {
      itemDepth = d;
      break;
    }
  }
  if (itemDepth < 2) return null;
  const listDepth = itemDepth - 1;
  const list = $from.node(listDepth);
  if (!indentableList(list, $from.node(listDepth - 1))) return null;
  const indent = indentOf(list);
  if (out ? indent <= 0 : indent >= MAX_INDENT) return null;
  // An item that can nest under the one before keeps doing that.
  if (!out && sinkListItem($from.node(itemDepth).type)(state)) return null;
  const tr = state.tr.setNodeMarkup($from.before(listDepth), undefined, { ...list.attrs, indent: indent + (out ? -1 : 1) });
  // The caret stays where it was.
  return tr.setSelection(state.selection.map(tr.doc, tr.mapping));
}
