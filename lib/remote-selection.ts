// The own selection stays on its text when others change the document.
//
// After a remote change y-tiptap puts the selection back from relative
// positions, then "recovers" endpoints it takes for misresolved after a
// structural change (@tiptap/y-tiptap 3.3.0, isMisresolvedAfterStructuralChange):
// every endpoint whose paragraph's text changed counts as such, and a
// paragraph with a block id is found again by its attributes. So when a
// collaborator typed in front of the selection in the same paragraph, the
// selection was set back to its old offset in that paragraph – onto other
// text ("pha B" instead of "Bravo") – and the cursor shown to the others
// moved with it. Since 3.3.3 y-tiptap recognises the paragraph itself when
// its attributes or text are unique; with several alike (the same text
// twice, table cells) the selection still jumps to another one.
//
// A relative position resolves exactly as long as the paragraph (the Yjs
// type) it points into still exists – also when the text at it was
// deleted, which resolves to where it was. Only for a deleted paragraph (a
// block replaced or moved) is a guess needed. This plugin puts endpoints of
// the first kind back where they resolve and leaves the second kind to
// y-tiptap.
//
// A caret in an empty block points to the block itself, whose end is behind
// what someone else writes there. One keystroke later it would stand between
// their letters ("M|ara"). It stays at the start instead, as a caret at the
// end of a line stays in front of what others add there.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import type { EditorView } from "@tiptap/pm/view";
import * as Y from "yjs";
import { NewBlockText, SharedText } from "./shared-text";

type Relative = { anchor: Y.RelativePosition; head: Y.RelativePosition; emptyBlock: boolean };

// Whether the type a relative position points into still exists.
export function positionAlive(doc: Y.Doc, position: Y.RelativePosition) {
  const id = position.item ?? position.type;
  // At the end of a root type (the document itself).
  if (!id) return position.tname !== null;
  try {
    const struct = Y.getItem(doc.store, id);
    if (!(struct instanceof Y.Item)) return false;
    // Before an item: its parent type; at the end of a type: that type.
    const type = position.item ? (struct.parent as Y.AbstractType<unknown> | null)?._item : struct;
    if (type === undefined) return false;
    return type === null || !type.deleted;
  } catch {
    return false;
  }
}

const key = new PluginKey("remoteSelection");

// A click moves the browser's caret at once, ProseMirror hears of it a moment
// later ("selectionchange"). What others write in between made it put the old
// selection back – in a document just opened its very start, and one wrote in
// front of the first line. So a caret that is already elsewhere counts.
// Drawing somebody's caret does the same without a change of the document,
// also the own one, announced as the editor gets the focus.
// Only after a click or key in the text, though: given the focus by the app
// (a closed dialog), the browser's caret stands at the start for a moment.
// A key from before the focus went there (⌘K for the quick search) is none.
const HEARD_WITHIN = 1000;
export function clickedSelection(view: EditorView): TextSelection | null {
  const { state, dom } = view;
  if (view.composing || !(state.selection instanceof TextSelection) || dom.ownerDocument.activeElement !== dom) return null;
  const root = view.root as Document & { getSelection?: () => globalThis.Selection | null };
  const at = (root.getSelection?.() ?? dom.ownerDocument.getSelection?.()) || null;
  if (!at?.isCollapsed || !at.focusNode || !dom.contains(at.focusNode)) return null;
  // The caret ProseMirror itself has set or read last is no click.
  const heard = (view as unknown as { domObserver?: { currentSelection?: { focusNode: Node | null; focusOffset: number } } }).domObserver?.currentSelection;
  if (heard && heard.focusNode === at.focusNode && heard.focusOffset === at.focusOffset) return null;
  try {
    const $pos = state.doc.resolve(view.posAtDOM(at.focusNode, at.focusOffset));
    return $pos.parent.isTextblock && (!state.selection.empty || $pos.pos !== state.selection.head) ? TextSelection.create(state.doc, $pos.pos) : null;
  } catch {
    return null;
  }
}

export const RemoteSelection = Extension.create({
  name: "remoteSelection",
  // Whoever writes with others also needs this one.
  addExtensions: () => [SharedText, NewBlockText],
  addProseMirrorPlugins() {
    // The selection as relative positions, taken before each Yjs
    // transaction (as y-tiptap does) and dropped after it.
    let before: Relative | null = null;
    let own: EditorView | null = null;
    // When the person last clicked or pressed a key in the text; 0 once
    // ProseMirror has heard of it.
    let used = 0;
    const clicked = (view: EditorView) => (Date.now() - used < HEARD_WITHIN ? clickedSelection(view) : null);
    return [
      new Plugin({
        key,
        view(view) {
          own = view;
          const { dom } = view;
          const use = () => {
            used = Date.now();
          };
          const events = ["pointerdown", "pointerup", "keydown"] as const;
          for (const event of events) dom.addEventListener(event, use, true);
          const left = () => {
            used = 0;
          };
          dom.addEventListener("blur", left);
          const release = () => {
            for (const event of events) dom.removeEventListener(event, use, true);
            dom.removeEventListener("blur", left);
            if (own === view) own = null;
          };
          const doc: Y.Doc | undefined = ySyncPluginKey.getState(view.state)?.doc;
          if (!doc) return { destroy: release };
          const capture = () => {
            if (before) return;
            const sync = ySyncPluginKey.getState(view.state);
            const selection = clicked(view) ?? view.state.selection;
            if (!sync?.binding?.mapping.size || sync.snapshot || sync.prevSnapshot || !(selection instanceof TextSelection))
              return;
            try {
              before = {
                anchor: absolutePositionToRelativePosition(selection.anchor, sync.type, sync.binding.mapping),
                head: absolutePositionToRelativePosition(selection.head, sync.type, sync.binding.mapping),
                emptyBlock: selection.empty && selection.$from.parent.isTextblock && !selection.$from.parent.content.size,
              };
            } catch {
              before = null;
            }
          };
          const clear = () => {
            before = null;
          };
          doc.on("beforeAllTransactions", capture);
          doc.on("afterAllTransactions", clear);
          return {
            destroy() {
              release();
              doc.off("beforeAllTransactions", capture);
              doc.off("afterAllTransactions", clear);
              before = null;
            },
          };
        },
        appendTransaction(transactions, _old, state) {
          // Nothing written and nothing selected, only drawn anew.
          if (own && transactions.every((tr) => !tr.docChanged && !tr.selectionSet)) {
            const at = clicked(own);
            return at && at.$head.doc === state.doc ? state.tr.setSelection(at) : null;
          }
          if (transactions.some((tr) => (tr.docChanged || tr.selectionSet) && !tr.getMeta(ySyncPluginKey))) used = 0;
          if (!before) return null;
          // Only changes of others; undo and redo restore their own selection.
          const remote = transactions.some((tr) => {
            const meta = tr.getMeta(ySyncPluginKey);
            return meta?.isChangeOrigin && !meta.isUndoRedoOperation;
          });
          const sync = ySyncPluginKey.getState(state);
          if (!remote || !sync?.binding || !(state.selection instanceof TextSelection)) return null;
          if (!positionAlive(sync.doc, before.anchor) || !positionAlive(sync.doc, before.head)) return null;
          try {
            let anchor = relativePositionToAbsolutePosition(sync.doc, sync.type, before.anchor, sync.binding.mapping),
              head = relativePositionToAbsolutePosition(sync.doc, sync.type, before.head, sync.binding.mapping);
            if (anchor === null || head === null) return null;
            if (before.emptyBlock) {
              const $caret = state.doc.resolve(anchor);
              if ($caret.parent.isTextblock) anchor = head = $caret.start();
            }
            if (anchor === state.selection.anchor && head === state.selection.head) return null;
            return state.tr.setSelection(TextSelection.between(state.doc.resolve(anchor), state.doc.resolve(head)));
          } catch {
            return null;
          }
        },
      }),
    ];
  },
});
