"use client";
// What every node view with controls of its own shares. Whether the editor
// around it is editable – live: node views are not drawn again when the
// editor turns read-only (reading mode on or off); editor.setEditable()
// announces it with an "update" event (issue #67).
import { useSyncExternalStore } from "react";
import type { Editor } from "@tiptap/core";

export function onEditableChange(editor: Editor, listener: (editable: boolean) => void) {
  let last = editor.isEditable;
  const check = () => {
    if (editor.isDestroyed || editor.isEditable === last) return;
    last = editor.isEditable;
    listener(last);
  };
  editor.on("update", check);
  return () => {
    editor.off("update", check);
  };
}

export function useEditorEditable(editor: Editor): boolean {
  return useSyncExternalStore(
    (notify) => onEditableChange(editor, notify),
    () => editor.isEditable,
    () => editor.isEditable,
  );
}

// Typing and clicks inside the node view belong to its controls, not the
// editor; only a drag that starts at the block's handle (data-drag-handle)
// goes to the editor, which moves the block.
export function nodeViewStopsEvent(event: Event): boolean {
  return !(event.type === "dragstart" && event.target instanceof HTMLElement && event.target.dataset.dragHandle !== undefined);
}
