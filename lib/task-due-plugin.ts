// Due dates on tasks: a chip at the right of the task line, outside the
// text so the caret never lands behind it (red when overdue, highlighted
// today), with 🔁 on a recurring task (#810, lib/task-repeat.ts). A date
// is set from the text menu or the toolbar (pickTaskDue); clicking the chip
// changes or removes it, or sets the repeat. The picker loads on first use
// (lib/task-due-picker.ts).
import { LOCALE_TAG, tr } from "./locale-tag";
import { dueLabel, dueState } from "./task-due";
import { parseTaskRepeat, taskRepeatText } from "./task-repeat";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";

// The labels and states of due dates need no editor (lib/task-due.ts).
export { localToday, dueLabel, dueState } from "./task-due";

export const taskDueKey = new PluginKey("taskDue");
function pickDate(view: EditorView, pos: number, anchor: HTMLElement) {
  void import("./task-due-picker").then((m) => m.pickDate(view, pos, anchor));
}

// The task around the cursor, if any.
export function taskAtSelection(view: EditorView) {
  const { $from } = view.state.selection;
  for (let d = $from.depth; d > 0; d--)
    if ($from.node(d).type.name === "taskItem") return { pos: $from.before(d), node: $from.node(d) };
  return null;
}
// Opens the date picker for the task around the cursor, below `anchor`.
export function pickTaskDue(view: EditorView, anchor: HTMLElement) {
  const task = taskAtSelection(view);
  if (!task) return false;
  pickDate(view, task.pos, anchor);
  return true;
}

function chip(view: EditorView, pos: number, node: PMNode, editable: boolean) {
  const due = node.attrs.due as string | null;
  const rule = parseTaskRepeat(node.attrs.repeat);
  const el = document.createElement(editable ? "button" : "span");
  el.contentEditable = "false";
  el.className = `task-due task-due-${due ? dueState(due, !!node.attrs.checked) : "later"}`;
  // The calendar in its own box: centred on its own, so the emoji's taller
  // line box does not push the date off the pill's middle.
  if (due) {
    const icon = document.createElement("span");
    icon.className = "task-due-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "📅";
    el.append(icon, dueLabel(due));
  }
  const repeat = rule ? taskRepeatText(rule, tr) : "";
  if (rule) {
    const icon = document.createElement("span");
    icon.className = "task-due-icon task-repeat-icon";
    icon.textContent = "🔁";
    icon.setAttribute("role", "img");
    icon.setAttribute("aria-label", repeat);
    el.append(icon);
  }
  const day = due ? new Date(`${due}T00:00:00Z`).toLocaleDateString(LOCALE_TAG, { timeZone: "UTC" }) : "";
  const title = [due ? tr(`Fällig am ${day}`, `Due on ${day}`) : "", repeat].filter(Boolean).join(" · ");
  el.title = editable ? tr(`${title} – klicken zum Ändern`, `${title} – click to change`) : title;
  if (editable && el instanceof HTMLButtonElement) {
    el.type = "button";
    const label = due ? tr(`Fälligkeit ${dueLabel(due)} ändern`, `Change due date ${dueLabel(due)}`) : tr("Fälligkeit setzen", "Set due date");
    el.setAttribute("aria-label", repeat ? `${label} (${repeat})` : label);
    el.addEventListener("mousedown", (event) => event.preventDefault());
    el.addEventListener("click", (event) => {
      event.preventDefault();
      pickDate(view, pos, el);
    });
  }
  return el;
}

export const TaskDue = Extension.create({
  name: "taskDue",
  addProseMirrorPlugins() {
    const editable = () => this.editor.isEditable;
    return [
      new Plugin({
        key: taskDueKey,
        props: {
          decorations(state) {
            const decorations: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (node.type.name !== "taskItem") return true;
              const first = node.firstChild;
              if (!first || !first.isTextblock || !(node.attrs.due || node.attrs.repeat)) return true;
              // After the task's first line, not inside its text.
              const after = pos + 1 + first.nodeSize;
              decorations.push(
                Decoration.widget(after, (view) => chip(view, pos, node, editable()), {
                  side: -1,
                  ignoreSelection: true,
                  key: `due-${pos}-${node.attrs.due}-${node.attrs.repeat}-${node.attrs.checked}-${editable()}`,
                }),
              );
              return true;
            });
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});
