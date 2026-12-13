// Ticking off a recurring task in the editor (#810, modules/document-model/task-repeat.ts):
// the next occurrence is inserted right after it, and the rule moves on to
// it. Appended to the tick itself, so the two are one change – one undo
// step, and one Yjs transaction for everyone else. Only the person who
// ticked it makes the copy: changes of others arrive already complete
// through the Yjs binding.
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { AttrStep, Mapping, ReplaceAroundStep } from "@tiptap/pm/transform";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { taskStatusOf } from "./task-status";
import { localToday } from "./task-due";
import { nextRepeatTask } from "./task-repeat-node";

export const taskRepeatKey = new PluginKey("taskRepeat");

const isDone = (attrs: Parameters<typeof taskStatusOf>[0]) => taskStatusOf(attrs) === "done";

// The change to append, or null. Exported for tests.
export function repeatTicked(
  transactions: readonly Transaction[],
  oldState: EditorState,
  newState: EditorState,
  today = localToday(),
): Transaction | null {
  const own = transactions.filter((tr) => tr.docChanged && !tr.getMeta(ySyncPluginKey));
  if (!own.length) return null;
  // Only ticking itself (attribute changes): a task pasted or moved while
  // done, or undone and redone, makes no copy.
  if (!own.every((tr) => tr.steps.every((step) => step instanceof AttrStep || step instanceof ReplaceAroundStep))) return null;
  const mapping = new Mapping();
  for (const tr of transactions) mapping.appendMapping(tr.mapping);
  const wasDone = new Set<number>();
  oldState.doc.descendants((node, pos) => {
    if (node.type.name === "taskItem" && isDone(node.attrs)) wasDone.add(mapping.map(pos));
    return true;
  });
  const ticked: number[] = [];
  newState.doc.descendants((node, pos) => {
    if (node.type.name === "taskItem" && node.attrs.repeat && isDone(node.attrs) && !wasDone.has(pos)) ticked.push(pos);
    return true;
  });
  if (!ticked.length) return null;
  const tr = newState.tr;
  // From the end, so earlier positions stay where they are.
  for (const pos of ticked.reverse()) {
    const node = tr.doc.nodeAt(pos);
    const next = node && nextRepeatTask(node, today);
    if (!node || !next) continue;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, repeat: null });
    tr.insert(pos + node.nodeSize, next);
  }
  return tr.docChanged ? tr : null;
}

export const taskRepeatPlugin = () => new Plugin({ key: taskRepeatKey, appendTransaction: (trs, oldState, newState) => repeatTicked(trs, oldState, newState) });
