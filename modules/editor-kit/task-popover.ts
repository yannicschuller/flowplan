// The small popover of a task line in the editor: the date picker
// (task-due-picker.ts) and the menu of an assignee (task-assignee-menu.ts).
// One at a time, fixed below what was clicked, closed by a click outside it
// or by Escape (the editor gets the focus back). What it changes goes to its
// task where that task is now (node-target.ts): a task someone else inserted
// above it meanwhile, now at the old position, is left alone.
import { nodeOf } from "@/modules/ui/dom-target";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { validBlockId } from "@/modules/document-model/block-find";
import { followScroll, stopFollowing } from "@/modules/ui/scroll-follow";
import { nodeTargetPosition, openedNode } from "./node-target";
import type { JsonValue } from "@/modules/shared/json-value";

export type TaskPopover = {
  box: HTMLDivElement;
  task: () => PMNode | null;
  patch: (attrs: Record<string, JsonValue | undefined>) => void;
  finish: (refocus: boolean) => void;
};

let closeOpen: (() => void) | null = null;

// A cut/paste replaces both the Yjs and ProseMirror nodes. Task items can
// live inside tables too, outside the set of linkable document blocks.
function pastedTaskPosition(doc: PMNode, blockId: string): number | undefined {
  let position: number | undefined;
  let ambiguous = false;
  doc.descendants((node, pos) => {
    if (node.type.name === "taskItem" && node.attrs.blockId === blockId) {
      if (position !== undefined) ambiguous = true;
      position = pos;
    }
  });
  return ambiguous ? undefined : position;
}

export function openTaskPopover(
  view: EditorView,
  pos: number,
  anchor: HTMLElement,
  { className, label, width, onFinish }: { className: string; label: string; width: number; onFinish?: () => void },
): TaskPopover | null {
  closeOpen?.();
  let opened = openedNode(view.state, { getPos: () => pos });
  if (opened?.node.type.name !== "taskItem") return null;
  const blockId = validBlockId(opened.node.attrs.blockId);
  const current = () => {
    if (done || view.isDestroyed || !view.editable) return null;
    const at = nodeTargetPosition(view.state, {}, opened) ?? (blockId ? pastedTaskPosition(view.state.doc, blockId) : undefined);
    if (at === undefined) return null;
    const node = view.state.doc.nodeAt(at);
    return node?.type.name === "taskItem" ? { node, at } : null;
  };
  const box = document.createElement("div");
  box.className = className;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", label);
  // Placed through the element's style object (strict CSP).
  const rect = anchor.getBoundingClientRect();
  Object.assign(box.style, {
    position: "fixed",
    left: `${Math.max(8, Math.min(rect.left, window.innerWidth - width))}px`,
    top: `${rect.bottom + 4}px`,
    zIndex: "1000",
  });
  let done = false;
  const finish = (refocus: boolean) => {
    if (done) return;
    done = true;
    if (closeOpen === close) closeOpen = null;
    onFinish?.();
    stopFollowing(box);
    box.remove();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", escape, true);
    if (refocus && !view.isDestroyed) view.focus();
  };
  const close = () => finish(false);
  const outside = (event: Event) => {
    if (!box.contains(nodeOf(event.target))) finish(false);
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish(true);
  };
  document.body.append(box);
  // Moves with the task while the page scrolls (#1189).
  followScroll(box, anchor);
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
  closeOpen = close;
  return {
    box,
    task: () => current()?.node ?? null,
    patch(attrs) {
      const found = current();
      if (!found) return;
      view.dispatch(view.state.tr.setNodeMarkup(found.at, undefined, { ...found.node.attrs, ...attrs }));
      opened = openedNode(view.state, { getPos: () => found.at });
    },
    finish,
  };
}
