// "Erledigte löschen" / "Delete checked items" (#1052): the checked tasks
// of a checklist go in one step – one-off lists kept in a page (shopping,
// packing) without deleting them line by line. Offered next to the bulk
// actions of #309 (lib/task-bulk.ts), for the same tasks: the checklist of
// a task, or the tasks in the chosen blocks or the selection.
//
// Checked means closed by the state the task shows (done or cancelled, the
// ticked box); a continued journal task shown open (#536), or one
// continued before that (shown as carried over), stays. A checked
// task goes with everything inside it – its text, further blocks and its
// checked subtasks – except its open subtasks: nothing still to do is lost
// unasked (as unticking leaves subtasks alone, lib/task-subtasks.ts). They
// move up one level and take its place, in their order, with their own
// open subtasks. A task list left without tasks goes too; where it was the
// only block of its container (the page, a column, a callout …) an empty
// paragraph takes its place.
//
// One transaction, so one undo step, and an ordinary edit: it reaches the
// others through Yjs, and the server indexes the document's tasks again
// when it is saved (lib/doc-tasks.ts syncDocTasks) – the same path as
// deleting task lines by hand, so "My tasks" and due-day notices follow.
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { isClosedStatus, isLegacyContinued, shownStatusOf } from "./task-status";

export type CheckedRemoval = {
  // The task items that go (the checked ones, and what goes with them).
  removed: number;
  // Open subtasks of a checked task that stay and move up a level.
  moved: number;
};

type Range = { from: number; to: number; content: PMNode[] };

const isTask = (node: PMNode) => node.type.name === "taskItem";
const isList = (node: PMNode) => node.type.name === "taskList";
export const isCheckedTask = (node: PMNode) => isTask(node) && isClosedStatus(shownStatusOf(node.attrs)) && !isLegacyContinued(node.attrs);

function countTasks(node: PMNode): number {
  let n = isTask(node) ? 1 : 0;
  node.descendants((child) => {
    if (isTask(child)) n++;
    return true;
  });
  return n;
}

// What stays of the items of a task list, rebuilt (used below a checked
// task, whose place they take): open items with what stays below them,
// checked ones replaced by their open subtasks.
function survivors(list: PMNode, chosen: (node: PMNode) => boolean): PMNode[] {
  const out: PMNode[] = [];
  list.forEach((item) => {
    if (!isTask(item)) return out.push(item);
    if (chosen(item)) {
      item.forEach((child) => {
        if (isList(child)) out.push(...survivors(child, chosen));
      });
      return;
    }
    const children: PMNode[] = [];
    item.forEach((child) => {
      if (!isList(child)) return children.push(child);
      const kept = survivors(child, chosen);
      if (kept.length) children.push(child.copy(Fragment.fromArray(kept)));
    });
    out.push(item.copy(Fragment.fromArray(children)));
  });
  return out;
}

type Plan = { ranges: Range[]; removed: number; moved: number };

// The changes inside a task list at `pos`; `kept` is how many items it
// keeps (none: the caller removes the list as a whole).
function planList(list: PMNode, pos: number, chosen: (node: PMNode, pos: number) => boolean, plan: Plan): number {
  let kept = 0;
  list.forEach((item, offset) => {
    const at = pos + 1 + offset;
    if (isTask(item) && chosen(item, at)) {
      const rescued: PMNode[] = [];
      item.forEach((child) => {
        if (isList(child)) rescued.push(...survivors(child, (node) => isCheckedTask(node)));
      });
      const movedTasks = rescued.reduce((n, node) => n + countTasks(node), 0);
      plan.removed += countTasks(item) - movedTasks;
      plan.moved += rescued.length;
      plan.ranges.push({ from: at, to: at + item.nodeSize, content: rescued });
      kept += rescued.length;
      return;
    }
    kept++;
    planIn(item, at, chosen, plan);
  });
  return kept;
}

// The changes in the task lists inside `node` (at `pos`, -1 for the doc).
function planIn(node: PMNode, pos: number, chosen: (node: PMNode, pos: number) => boolean, plan: Plan) {
  node.forEach((child, offset) => {
    const at = pos + 1 + offset;
    if (isList(child)) {
      const inner: Plan = { ranges: [], removed: 0, moved: 0 };
      const kept = planList(child, at, chosen, inner);
      plan.removed += inner.removed;
      plan.moved += inner.moved;
      if (kept) plan.ranges.push(...inner.ranges);
      else {
        // The list goes as a whole; a container needs one block at least.
        const filler = node.childCount === 1 ? node.type.contentMatch.defaultType?.createAndFill() : null;
        plan.ranges.push({ from: at, to: at + child.nodeSize, content: filler ? [filler] : [] });
      }
    } else if (!child.isLeaf && !child.isText) planIn(child, at, chosen, plan);
  });
}

// The plan for these task positions (as lib/task-bulk.ts gives them: a task
// always with its subtasks): which of them go.
function planFor(doc: PMNode, positions: number[]): Plan {
  const set = new Set(positions);
  const plan: Plan = { ranges: [], removed: 0, moved: 0 };
  planIn(doc, -1, (node, pos) => set.has(pos) && isCheckedTask(node), plan);
  return plan;
}

// How many tasks would go and how many open subtasks move up (for the
// question before); `removed` 0 greys the action out.
export function checkedRemoval(doc: PMNode, positions: number[]): CheckedRemoval {
  const { removed, moved } = planFor(doc, positions);
  return { removed, moved };
}

// Whether any of these tasks is checked (else the action is greyed out).
export function canDeleteChecked(doc: PMNode, positions: number[]): boolean {
  return positions.some((pos) => {
    const node = doc.nodeAt(pos);
    return !!node && isCheckedTask(node);
  });
}

// The change, or null when nothing is checked.
export function deleteCheckedTasks(state: EditorState, positions: number[]): Transaction | null {
  const plan = planFor(state.doc, positions);
  if (!plan.ranges.length) return null;
  const tr = state.tr;
  // From the end, so the earlier positions still hold.
  for (const range of [...plan.ranges].sort((a, b) => b.from - a.from))
    tr.replaceWith(range.from, range.to, Fragment.fromArray(range.content));
  return tr.docChanged ? tr : null;
}

type T = (de: string, en: string) => string;

// The question before (confirmDanger), with the count, and its button.
// `undoKeys`: the hint for undo as useKeyboardHints().suffix() writes it, ""
// where nobody can press it.
export function deleteCheckedQuestion(t: T, { removed, moved }: CheckedRemoval, undoKeys: string): { text: string; confirm: string } {
  const what =
    removed === 1
      ? t("1 erledigte Aufgabe löschen?", "Delete 1 checked item?")
      : t(`${removed} erledigte Aufgaben löschen?`, `Delete ${removed} checked items?`);
  const kept = moved
    ? " " + t("Offene Unteraufgaben bleiben und rücken eine Ebene hoch.", "Open subtasks stay and move up one level.")
    : "";
  return { text: `${what}${kept} ${t(`Das lässt sich rückgängig machen${undoKeys}.`, `This can be undone${undoKeys}.`)}`, confirm: t("Löschen", "Delete") };
}

// Whether these tasks are still the same, at the same places, after the
// question was open (others may have edited meanwhile): only then do the
// positions still name them.
export function sameTasks(before: PMNode, now: PMNode, positions: number[]): boolean {
  if (before === now) return true;
  return positions.every((pos) => {
    if (pos >= now.content.size) return false;
    const a = before.nodeAt(pos);
    const b = now.nodeAt(pos);
    return !!a && !!b && a.eq(b);
  });
}
