// Undo and redo that come from the browser itself instead of a key the
// editor handles: Safari's Edit menu, shaking an iPhone, the undo button of
// the iPad's keyboard, or ⌘Z in a field beside the text. WebKit keeps one
// undo history for the whole page, so ⌘Z in a toggle's title took back the
// letters typed anywhere in the document, straight in its DOM, and that was
// saved. The text only ever changes through the editor's own history.
import { Extension } from "@tiptap/core";
import { redo, undo } from "@tiptap/pm/history";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { yUndoPluginKey } from "@tiptap/y-tiptap";

export type UndoStep = "undo" | "redo";

export const nativeUndoStep = (inputType: string): UndoStep | null => (inputType === "historyUndo" ? "undo" : inputType === "historyRedo" ? "redo" : null);

/** ⌘Z / Ctrl+Z, with Shift or as Ctrl+Y the way back. */
export function undoKeyStep(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): UndoStep | null {
  if (e.altKey || e.metaKey === e.ctrlKey) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  return key === "y" && !e.shiftKey ? "redo" : null;
}

/** One step of the editor's own history: Yjs, or ProseMirror's without it. */
export function editorUndo(view: EditorView, step: UndoStep) {
  const shared = yUndoPluginKey.getState(view.state)?.undoManager;
  if (shared) shared[step]();
  else (step === "undo" ? undo : redo)(view.state, view.dispatch);
}

export const NativeUndo = Extension.create({
  name: "nativeUndo",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("nativeUndo"),
        props: {
          handleDOMEvents: {
            beforeinput(view, event) {
              const step = nativeUndoStep(event.inputType);
              // A field inside the text (a caption, a formula) has its own.
              if (step || !step || (event.target as Element | null)?.closest?.("input, textarea")) return false;
              event.preventDefault();
              // Aimed at another field: nothing here may change.
              if (view.hasFocus() && view.editable) editorUndo(view, step);
              return true;
            },
          },
        },
      }),
    ];
  },
});
