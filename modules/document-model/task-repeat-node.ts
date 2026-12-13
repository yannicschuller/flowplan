// The next occurrence of a recurring task (#810, modules/document-model/task-repeat.ts) as a
// ProseMirror node – shared by the editor (modules/document-model/task-repeat-plugin.ts) and
// the server (modules/tasks/doc-tasks.ts changeDocTask), so both make the same task.
import type { Node as PMNode } from "@tiptap/pm/model";
import { nextTaskDue, parseTaskRepeat } from "./task-repeat";

// Attributes a copy starts without: it is open, not carried over in a
// journal, and its blocks get ids of their own (modules/document-model/block-ids-plugin.ts).
const FRESH_TASK = { checked: false, status: null, symbol: null, journalSince: null, journalContinued: null, journalWas: null };

function fresh(node: PMNode): PMNode {
  if (node.isText) return node;
  let attrs = node.attrs;
  if (attrs.blockId) attrs = { ...attrs, blockId: null };
  if (node.type.name === "taskItem") attrs = { ...attrs, ...FRESH_TASK };
  if (node.isLeaf) return attrs === node.attrs ? node : node.type.create(attrs, null, node.marks);
  const children: PMNode[] = [];
  node.forEach((child) => children.push(fresh(child)));
  return node.type.create(attrs, children, node.marks);
}

// The task that follows `task` (a task item with a rule) once it is ticked
// off on `today`: its text and subtasks, all open, due on the next day of
// the rule, carrying the rule. Null without a valid rule.
export function nextRepeatTask(task: PMNode, today: string): PMNode | null {
  const rule = parseTaskRepeat(task.attrs.repeat);
  if (task.type.name !== "taskItem" || !rule) return null;
  const copy = fresh(task);
  return copy.type.create({ ...copy.attrs, due: nextTaskDue(rule, task.attrs.due, today), repeat: task.attrs.repeat }, copy.content, copy.marks);
}
