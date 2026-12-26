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
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { liveBinding, toAbsolute, toRelative } from "./yjs-positions";

type Relative = { anchor: Y.RelativePosition; head: Y.RelativePosition };

// Whether the type a relative position points into still exists.
export function positionAlive(doc: Y.Doc, position: Y.RelativePosition) {
  const id = position.item ?? position.type;
  // At the end of a root type (the document itself).
  if (!id) return position.tname !== null;
  try {
    const struct = Y.getItem(doc.store, id);
    if (!(struct instanceof Y.Item)) return false;
    // Before an item: its parent type; at the end of a type: that type.
    const type = position.item ? (struct.parent instanceof Y.AbstractType ? struct.parent._item : undefined) : struct;
    if (type === undefined) return false;
    return type === null || !type.deleted;
  } catch {
    return false;
  }
}

const key = new PluginKey("remoteSelection");

export const RemoteSelection = Extension.create({
  name: "remoteSelection",
  addProseMirrorPlugins() {
    // The selection as relative positions, taken before each Yjs
    // transaction (as y-tiptap does) and dropped after it.
    let before: Relative | null = null;
    return [
      new Plugin({
        key,
        view(view) {
          const doc: Y.Doc | undefined = ySyncPluginKey.getState(view.state)?.doc;
          if (!doc) return {};
          const capture = () => {
            if (before) return;
            const binding = liveBinding(view.state);
            const selection = view.state.selection;
            if (!binding || !(selection instanceof TextSelection)) return;
            const anchor = toRelative(binding, selection.anchor),
              head = toRelative(binding, selection.head);
            before = anchor && head ? { anchor, head } : null;
          };
          const clear = () => {
            before = null;
          };
          doc.on("beforeAllTransactions", capture);
          doc.on("afterAllTransactions", clear);
          return {
            destroy() {
              doc.off("beforeAllTransactions", capture);
              doc.off("afterAllTransactions", clear);
              before = null;
            },
          };
        },
        appendTransaction(transactions, _old, state) {
          if (!before) return null;
          // Only changes of others; undo and redo restore their own selection.
          const remote = transactions.some((tr) => {
            const meta = tr.getMeta(ySyncPluginKey);
            return meta?.isChangeOrigin && !meta.isUndoRedoOperation;
          });
          const binding = liveBinding(state);
          if (!remote || !binding || !(state.selection instanceof TextSelection)) return null;
          if (!positionAlive(binding.doc, before.anchor) || !positionAlive(binding.doc, before.head)) return null;
          const anchor = toAbsolute(binding, before.anchor),
            head = toAbsolute(binding, before.head);
          if (anchor === null || head === null) return null;
          if (anchor < 0 || head < 0 || anchor > state.doc.content.size || head > state.doc.content.size) return null;
          if (anchor === state.selection.anchor && head === state.selection.head) return null;
          return state.tr.setSelection(TextSelection.between(state.doc.resolve(anchor), state.doc.resolve(head)));
        },
      }),
    ];
  },
});
