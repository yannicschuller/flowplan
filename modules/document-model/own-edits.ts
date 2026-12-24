// Whose change a transaction is, for plugins that tidy the document after
// it (#1633). Every open editor sees every change: a plugin that also tidies
// what arrives from others (or the document as it loads) does so in each
// browser at once, and Yjs keeps all of the results – joined lists, added
// cells and columns came out twice. So only the editor in which a change was
// made tidies after it.
import type { Transaction } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";

type SyncMeta = { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean };

// The Yjs binding's note on a change – for a step another plugin appended,
// that of the change it was appended to. None on this person's own edits.
export function syncMetaOf(tr: Transaction): SyncMeta | undefined {
  const root = (tr.getMeta("appendedTransaction") as Transaction | undefined) ?? tr;
  return root.getMeta(ySyncPluginKey) as SyncMeta | undefined;
}
// Changes of others, the document as it loads, versions shown. This
// person's own undo and redo come through the binding too, but are own.
export function isRemoteChange(tr: Transaction) {
  const sync = syncMetaOf(tr);
  return !!sync && !sync.isUndoRedoOperation;
}
export const hasOwnEdit = (transactions: readonly Transaction[]) => transactions.some((tr) => tr.docChanged && !isRemoteChange(tr));
