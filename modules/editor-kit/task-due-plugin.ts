// Due dates on tasks: a chip at the right of the task line, outside the
// text so the caret never lands behind it (red when overdue, highlighted
// today), with 🔁 on a recurring task (#810, modules/document-model/task-repeat.ts). A date
// is set from the text menu or the toolbar (pickTaskDue); clicking the chip
// changes or removes it, or sets the repeat. The picker loads on first use
// (modules/editor-kit/task-due-picker.ts). The people a task is given to (#998,
// modules/document-model/task-assignee.ts) show as avatars before the date; clicking one opens
// its menu (modules/editor-kit/task-assignee-menu.ts).
import { z } from "zod";
import { tr } from "@/modules/i18n/locale-tag";
import { dueLabel, dueState } from "@/modules/document-model/task-due";
import { parseTaskRepeat, taskRepeatText } from "@/modules/document-model/task-repeat";
import { parseTaskAssignees } from "@/modules/document-model/task-assignee";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";

export const taskDueKey = new PluginKey("taskDue");
function pickDate(view: EditorView, pos: number, anchor: HTMLElement) {
  import("./task-due-picker").then((m) => m.pickDate(view, pos, anchor)).catch((error) => {
    throw error;
  });
}

// The task whose own line (its first paragraph) holds the cursor (#997, #998:
// "@" there gives the task to a person), or null.
export function taskLineAt(state: EditorState) {
  const { $from } = state.selection;
  if ($from.depth < 2 || $from.parent.type.name !== "paragraph" || $from.index(-1) !== 0) return null;
  const item = $from.node(-1);
  return item.type.name === "taskItem" ? { pos: $from.before(-1), node: item } : null;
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
  const due = (z.string().safeParse(node.attrs.due).data ?? null);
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
  const day = due || "";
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

// What the editor knows of a person (#998): the name now and the profile
// picture (modules/ui/ui/ui.tsx), by user id. Without it, the name stored with
// the task and its initials.
export type TaskPersonLookup = (id: string) => { name: string; picture?: string | null } | null;

// The avatar of a person a task is given to (#998), as the database's people
// chips show them: the picture or the initials on the pastel of the name
// (globals.css .avatar). Set through the element's style object (CSSOM, not
// a style attribute – strict CSP).
function avatar(name: string, picture: string | null | undefined) {
  const el = document.createElement("span");
  el.className = `avatar small task-assignee-avatar${picture ? " has-picture" : ""}`;
  const tint = `var(--avatar-tint-${(name.charCodeAt(0) || 0) % 4})`;
  el.style.setProperty("--avatar-tint", tint);
  if (picture) {
    el.style.outlineColor = tint;
    const img = document.createElement("img");
    img.src = picture;
    img.alt = "";
    img.loading = "lazy";
    img.addEventListener("error", () => {
      el.classList.remove("has-picture");
      img.replaceWith(initials(name));
    });
    el.append(img);
  } else el.append(initials(name));
  return el;
}
const initials = (name: string) =>
  name
    .split(" ")
    .map((n) => n[0] || "")
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

function people(view: EditorView, pos: number, node: PMNode, editable: boolean, lookup: TaskPersonLookup | null) {
  const list = parseTaskAssignees(node.attrs.assignees);
  if (!list.length) return null;
  const box = document.createElement("span");
  box.className = "task-people";
  // More than three: three avatars and "+n".
  const shown = list.slice(0, 3);
  box.dataset.count = String(Math.min(list.length, 4));
  for (const person of shown) {
    const known = lookup?.(person.id) || null;
    const name = known?.name || person.name || tr("Unbekannte Person", "Unknown person");
    const el = document.createElement(editable ? "button" : "span");
    el.className = "task-assignee";
    el.contentEditable = "false";
    el.title = editable ? tr(`Zugewiesen an ${name} – klicken zum Ändern`, `Assigned to ${name} – click to change`) : tr(`Zugewiesen an ${name}`, `Assigned to ${name}`);
    el.setAttribute("aria-label", tr(`Zugewiesen an ${name}`, `Assigned to ${name}`));
    el.append(avatar(name, known?.picture));
    if (editable && el instanceof HTMLButtonElement) {
      el.type = "button";
      el.setAttribute("aria-haspopup", "dialog");
      el.addEventListener("mousedown", (event) => event.preventDefault());
      el.addEventListener("click", async (event) => {
        event.preventDefault();
        await import("./task-assignee-menu").then((m) => m.assigneeMenu(view, pos, person.id, name, el));
      });
    }
    box.append(el);
  }
  if (list.length > shown.length) {
    const more = document.createElement("span");
    more.className = "task-people-more";
    more.textContent = `+${list.length - shown.length}`;
    more.title = list
      .slice(shown.length)
      .map((p) => lookup?.(p.id)?.name || p.name)
      .join(", ");
    box.append(more);
  }
  return box;
}

type TaskDueOptions = { person: TaskPersonLookup | null };
export const TaskDue = Extension.create<TaskDueOptions>({
  name: "taskDue",
  addOptions() {
    return { person: null };
  },
  addProseMirrorPlugins() {
    const editable = () => this.editor.isEditable;
    const lookup = () => this.options.person;
    return [
      new Plugin({
        key: taskDueKey,
        props: {
          decorations(state) {
            const decorations: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (node.type.name !== "taskItem") return true;
              const first = node.firstChild;
              if (!first || !first.isTextblock || !(node.attrs.due || node.attrs.repeat || node.attrs.assignees)) return true;
              // After the task's first line, not inside its text: the people
              // it is given to (#998), then the date.
              const after = pos + 1 + first.nodeSize;
              decorations.push(
                Decoration.widget(
                  after,
                  (view) => {
                    const meta = document.createElement("span");
                    meta.className = "task-meta";
                    meta.contentEditable = "false";
                    const who = people(view, pos, node, editable(), lookup());
                    if (who) meta.append(who);
                    if (node.attrs.due || node.attrs.repeat) meta.append(chip(view, pos, node, editable()));
                    return meta;
                  },
                  {
                    side: -1,
                    ignoreSelection: true,
                    key: `due-${pos}-${node.attrs.due}-${node.attrs.repeat}-${node.attrs.assignees}-${node.attrs.checked}-${editable()}`,
                  },
                ),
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
