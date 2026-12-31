"use client";
// Whether the editor around a React node view is editable – live.
import { useSyncExternalStore } from "react";
import type { Editor } from "@tiptap/core";
import { onEditableChange } from "@/lib/editable-change";

export { onEditableChange };

export function useEditorEditable(editor: Editor): boolean {
  return useSyncExternalStore(
    (notify) => onEditableChange(editor, notify),
    () => editor.isEditable,
    () => editor.isEditable,
  );
}
