// "Aufgabe löschen" in My tasks (#882): takes one task item out of its
// document – with its subtasks – and puts it back for "Rückgängig". Pure
// (ProseMirror only); modules/tasks/doc-tasks.ts deleteDocTask/restoreDocTask run it
// inside rewriteDocument, the same path as ticking a task off.
//
// The task is the `index`-th task item of the document in document order
// (as extractTasks and changeDocTask count). Where taking it out would leave
// its parent without the content it needs – the only item of a task list –
// the parent goes with it, up to the document; a document left empty keeps
// one empty paragraph in its place (`placeholder`). The removed node is kept
// with the path of child indexes it had, and restoring inserts it there
// again, or refuses when the document no longer fits.
import type { removedTaskSchema } from "./removed-task-schema";
import { Fragment, Node as PMNode, type Schema } from "@tiptap/pm/model";

export type RemovedTask = {
  // Child indexes from the document down to the removed node.
  path: number[];
  // The removed node (a task item, or the block that held only it).
  node: ReturnType<typeof removedTaskSchema.parse>["node"];
  // The document would have been empty: an empty paragraph took its place.
  placeholder?: boolean;
};

// The path of the `index`-th task item (pre-order), or null.
export function taskItemPath(doc: PMNode, index: number): number[] | null {
  let count = -1;
  let found: number[] | null = null;
  const walk = (node: PMNode, path: number[]) => {
    node.forEach((child, _offset, i) => {
      if (found || child.isText || child.isLeaf) return;
      const here = [...path, i];
      if (child.type.name === "taskItem" && ++count === index) {
        found = here;
        return;
      }
      walk(child, here);
    });
  };
  walk(doc, []);
  return found;
}

export function nodeAtPath(doc: PMNode, path: readonly number[]): PMNode | null {
  let node: PMNode = doc;
  for (const i of path) {
    if (!Number.isInteger(i) || i < 0 || i >= node.childCount) return null;
    node = node.child(i);
  }
  return node;
}

// `node` with the children of the node at `path` (the node itself for [])
// replaced by what `change` makes of them.
function changeChildren(node: PMNode, path: readonly number[], change: (parent: PMNode) => Fragment): PMNode {
  if (!path.length) return node.copy(change(node));
  const [i, ...rest] = path;
  const children: PMNode[] = [];
  node.forEach((child, _offset, j) => children.push(j === i ? changeChildren(child, rest, change) : child));
  return node.copy(Fragment.fromArray(children));
}
const without = (parent: PMNode, i: number) => {
  const children: PMNode[] = [];
  parent.forEach((child, _offset, j) => j !== i && children.push(child));
  return Fragment.fromArray(children);
};
const withAt = (parent: PMNode, i: number, node: PMNode, replace = false) => {
  const children: PMNode[] = [];
  parent.forEach((child) => children.push(child));
  children.splice(i, replace ? 1 : 0, node);
  return Fragment.fromArray(children);
};

// Takes the `index`-th task item out; `matches` checks it is still the task
// the person saw. Null when there is no such task or it does not match.
export function removeTaskAt(doc: PMNode, index: number, matches: (item: PMNode) => boolean): { doc: PMNode; removed: RemovedTask } | null {
  const found = taskItemPath(doc, index);
  if (!found) return null;
  const item = nodeAtPath(doc, found)!;
  if (!matches(item)) return null;
  let path = found;
  // Up while the parent cannot do without the node.
  while (path.length > 1) {
    const parent = nodeAtPath(doc, path.slice(0, -1))!;
    if (parent.type.validContent(without(parent, path[path.length - 1]))) break;
    path = path.slice(0, -1);
  }
  const at = path[path.length - 1];
  const node = nodeAtPath(doc, path)!;
  const parentPath = path.slice(0, -1);
  const parent = nodeAtPath(doc, parentPath)!;
  const rest = without(parent, at);
  if (parent.type.validContent(rest)) return { doc: changeChildren(doc, parentPath, () => rest), removed: { path, node: node.toJSON() } };
  // The document itself would be empty.
  const paragraph = doc.type.schema.nodes.paragraph?.create();
  if (!paragraph) return null;
  return {
    doc: changeChildren(doc, parentPath, (p) => withAt(p, at, paragraph, true)),
    removed: { path, node: node.toJSON(), placeholder: true },
  };
}

// Puts a removed task back where it was. Null when the document changed so
// that it no longer fits there, or the node is no valid block with a task.
export function restoreTask(doc: PMNode, removed: RemovedTask, schema: Schema = doc.type.schema): PMNode | null {
  if (!removed.path.length) return null;
  let node: PMNode;
  try {
    node = PMNode.fromJSON(schema, removed.node);
    node.check();
  } catch {
    return null;
  }
  let hasTask = node.type.name === "taskItem";
  node.descendants((child) => {
    if (child.type.name === "taskItem") hasTask = true;
    return !hasTask;
  });
  if (!hasTask) return null;
  const parentPath = removed.path.slice(0, -1);
  const at = removed.path[removed.path.length - 1];
  const parent = nodeAtPath(doc, parentPath);
  if (!parent || at > parent.childCount) return null;
  // The empty paragraph that kept the document is replaced, if still empty.
  const replace = !!removed.placeholder && at < parent.childCount && parent.child(at).type.name === "paragraph" && parent.child(at).content.size === 0;
  const next = withAt(parent, at, node, replace);
  if (!parent.type.validContent(next)) return null;
  return changeChildren(doc, parentPath, () => next);
}
