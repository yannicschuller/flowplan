// The menu of a task's avatar in the editor (#998, lib/task-due-plugin.ts),
// loaded on first use: who the task is given to and "Zuweisung entfernen".
// Another person is given the task with "@" in its line.
import { tr } from "./locale-tag";
import { withoutTaskAssignee } from "./task-assignee";
import { followScroll, stopFollowing } from "./scroll-follow";
import type { EditorView } from "@tiptap/pm/view";
import { addBackCloser } from "./back-layers";
import { popoverRoom } from "./popover-room";

export function assigneeMenu(view: EditorView, pos: number, userId: string, name: string, anchor: HTMLElement) {
  document.querySelector(".task-due-popover")?.remove();
  const node = view.state.doc.nodeAt(pos);
  if (node?.type.name !== "taskItem") return;
  const box = document.createElement("div");
  box.className = "task-due-popover task-assignee-popover";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", tr("Zugewiesene Person", "Assignee"));
  const label = document.createElement("span");
  label.className = "task-assignee-name";
  label.textContent = name;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "task-due-remove";
  remove.textContent = tr("Zuweisung entfernen", "Remove assignee");
  box.append(label, remove);
  // Placed through the element's style object (strict CSP), as the date picker.
  const rect = anchor.getBoundingClientRect();
  Object.assign(box.style, {
    position: "fixed",
    left: `${Math.max(8, Math.min(rect.left, window.innerWidth - 260))}px`,
    top: `${rect.bottom + 4}px`,
    zIndex: "1000",
  });
  let done = false;
  const finish = (refocus: boolean) => {
    if (done) return;
    done = true;
    stopFollowing(box);
    box.remove();
    unregister();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", escape, true);
    if (refocus && !view.isDestroyed) view.focus();
  };
  const outside = (event: Event) => {
    if (!box.contains(event.target as Node)) finish(false);
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish(true);
  };
  remove.addEventListener("click", (event) => {
    event.preventDefault();
    const task = view.state.doc.nodeAt(pos);
    if (task?.type.name === "taskItem")
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...task.attrs, assignees: withoutTaskAssignee(task.attrs.assignees, userId) }));
    finish(true);
  });
  document.body.append(box);
  box.style.top = `${Math.round(popoverRoom(box, rect).top)}px`;
  // Moves with the task while the page scrolls (#1189).
  followScroll(box, anchor);
  const unregister = addBackCloser(() => finish(false));
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
  remove.focus();
}
