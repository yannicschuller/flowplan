// Undo and redo that come from the browser itself instead of a key the
// editor handles: Safari's Edit menu, shaking an iPhone, the undo button of
// the iPad's keyboard, or ⌘Z in a field beside the text. WebKit keeps one
// undo history for the whole page, so ⌘Z in a toggle's title took back the
// letters typed anywhere in the document, straight in its DOM, and that was
// saved. The text only ever changes through the editor's own history.
import { Extension } from "@tiptap/core";
import { redo, redoDepth, undo } from "@tiptap/pm/history";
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

/** Whether the editor's own history has a step to redo. */
export function editorCanRedo(view: EditorView) {
  const shared = yUndoPluginKey.getState(view.state)?.undoManager;
  return shared ? shared.redoStack.length > 0 : redoDepth(view.state) > 0;
}

/** Chrome and Electron: "Edit → Redo" exists only while the browser itself has
 *  a step to redo. An undo handled here leaves it none, so the menu did
 *  nothing (no beforeinput came). One step of its own then: a letter typed and
 *  taken back in an element that is gone again, so redoing it changes nothing
 *  even where nobody handles it. */
export function keepNativeRedo(view: EditorView) {
  const doc = view.dom.ownerDocument;
  const agent = doc.defaultView?.navigator.userAgent ?? "";
  if (!/Chrom(e|ium)\//.test(agent) || /\bAndroid\b/.test(agent)) return;
  const field = doc.activeElement;
  const selection = doc.getSelection();
  if (!(field instanceof HTMLElement) || !field.isContentEditable || !selection?.rangeCount || doc.queryCommandEnabled("redo")) return;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const quiet = (event: Event) => event.stopImmediatePropagation();
  const events = ["beforeinput", "input"];
  // What scrolls around the text stays where it is, whatever the browser does.
  const places: [Element, number, number][] = [];
  for (let el: Element | null = field; el; el = el.parentElement) if (el.scrollTop || el.scrollLeft) places.push([el, el.scrollTop, el.scrollLeft]);
  const scratch = doc.createElement("span");
  scratch.textContent = "x";
  // Out of the text's flow at the window's corner: nothing scrolls to it.
  scratch.style.cssText = "position:fixed;top:0;left:0";
  // ProseMirror takes every change of its DOM for typing.
  const { domObserver } = view as unknown as { domObserver: { stop: () => void; start: () => void } };
  domObserver.stop();
  for (const type of events) doc.defaultView!.addEventListener(type, quiet, true);
  try {
    field.append(scratch);
    selection.collapse(scratch.firstChild, 1);
    if (doc.execCommand("insertText", false, "x")) doc.execCommand("undo");
  } finally {
    scratch.remove();
    for (const type of events) doc.defaultView!.removeEventListener(type, quiet, true);
    if (anchorNode && focusNode) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    for (const [el, top, left] of places) {
      if (el.scrollTop !== top) el.scrollTop = top;
      if (el.scrollLeft !== left) el.scrollLeft = left;
    }
    domObserver.start();
  }
}

// After an undo by key (#1987) the same step, but never in the keystroke
// itself: once the keys rest, only while there is something to redo, and
// not while an input method (IME) composes, whose text the moved selection
// would break off. Later undos find the browser's step still there and do
// nothing (keepNativeRedo()).
export const REDO_AFTER_KEYS_MS = 150;
const waiting = new WeakMap<EditorView, ReturnType<typeof setTimeout>>();
export function keepNativeRedoAfterKeys(view: EditorView) {
  clearTimeout(waiting.get(view));
  waiting.set(
    view,
    setTimeout(() => {
      waiting.delete(view);
      if (!view.isDestroyed && !view.composing && view.editable && view.dom.contains(view.dom.ownerDocument.activeElement) && editorCanRedo(view)) keepNativeRedo(view);
    }, REDO_AFTER_KEYS_MS),
  );
}

export const NativeUndo = Extension.create({
  name: "nativeUndo",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("nativeUndo"),
        props: {
          handleDOMEvents: {
            // The history's own keymap undoes (handleKeyDown would come after
            // it, and so never); this only looks on.
            keydown(view, event) {
              const field = (event.target as Element | null)?.closest?.("input, textarea");
              if (!field && !event.isComposing && undoKeyStep(event) === "undo") keepNativeRedoAfterKeys(view);
              return false;
            },
            beforeinput(view, event) {
              const step = nativeUndoStep(event.inputType);
              // A field inside the text (a caption, a formula) has its own.
              if (!step || (event.target as Element | null)?.closest?.("input, textarea")) return false;
              event.preventDefault();
              // Aimed at another field: nothing here may change.
              if (view.hasFocus() && view.editable) {
                editorUndo(view, step);
                if (step === "undo") keepNativeRedo(view);
              }
              return true;
            },
          },
        },
      }),
    ];
  },
});
