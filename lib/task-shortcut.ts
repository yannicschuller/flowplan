// "- [ ] " typed as in Markdown: "- " has already made a bullet, so "[ ] "
// ("[] ", "[x] " for a ticked one) at the start of a bullet turns that item
// into a task. The list is split around it, a task list right before takes
// it in. In a plain paragraph TipTap's own rule makes the task.
import { InputRule } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";

export const BULLET_TASK_RULE = /^\s*\[([ xX]?)\]\s$/;

// The bullet holding the marker (from `from` to `to`, at the start of its
// line) as a task; its text, sub-items, block id and colour stay.
export function taskFromMarker(tr: Transaction, from: number, to: number, checked: boolean): boolean {
  const $from = tr.doc.resolve(from);
  const depth = $from.depth - 1;
  if (depth < 2 || $from.parent.type.name !== "paragraph" || from !== $from.start() || $from.index(depth) !== 0) return false;
  const item = $from.node(depth),
    list = $from.node(depth - 1);
  if (item.type.name !== "listItem" || list.type.name !== "bulletList") return false;
  const { taskList, taskItem } = tr.doc.type.schema.nodes;
  if (!taskList || !taskItem) return false;
  const kept = (node: PMNode, type: PMNode["type"]) =>
    Object.fromEntries(Object.keys(type.spec.attrs ?? {}).filter((key) => key in node.attrs).map((key) => [key, node.attrs[key]]));
  const line = $from.parent;
  const content = item.content.replaceChild(0, line.copy(line.content.cut(to - from)));
  const task = taskItem.create({ ...kept(item, taskItem), checked }, content);
  const index = $from.index(depth - 1);
  const before: PMNode[] = [],
    after: PMNode[] = [];
  list.forEach((node, _offset, i) => void (i < index ? before.push(node) : i > index && after.push(node)));
  const listAttrs = kept(list, taskList);
  // The list's own id stays with its first part.
  if (before.length && "blockId" in listAttrs) listAttrs.blockId = null;
  const parts: PMNode[] = [taskList.create(listAttrs, task)];
  if (before.length) parts.unshift(list.copy(Fragment.fromArray(before)));
  if (after.length) parts.push(list.type.create("blockId" in list.attrs ? { ...list.attrs, blockId: null } : list.attrs, after));
  const start = $from.before(depth - 1),
    $start = tr.doc.resolve(start);
  if (!$start.parent.canReplace($start.index(), $start.index() + 1, Fragment.fromArray(parts))) return false;
  tr.replaceWith(start, start + list.nodeSize, parts);
  const at = start + (before.length ? parts[0].nodeSize : 0);
  // Into the task's line: past the list, the item and the paragraph.
  tr.setSelection(TextSelection.create(tr.doc, at + 3));
  if (!before.length && $start.nodeBefore?.type === taskList) tr.join(start);
  return true;
}

export const bulletTaskRule = () =>
  new InputRule({
    find: BULLET_TASK_RULE,
    handler: ({ state, range, match }) => (taskFromMarker(state.tr, range.from, range.to, match[1].toLowerCase() === "x") ? undefined : null),
  });
