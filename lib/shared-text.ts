// Two people who start typing in the same empty block.
//
// An empty paragraph has no Yjs text yet; y-tiptap creates one with the first
// letter. Two people who write their first letter before they have each
// other's create one each. Both texts are shown, and both sides then join
// them on their own: y-tiptap moves the later one into the first at its
// author, and the other person's next keystroke writes the whole paragraph
// into the first and deletes the second. The letters copied by both stood
// there twice, and what was typed meanwhile ended up in the wrong place.
//
// So everyone has to write into the same text:
// - A block that is empty when somebody types into it first gets a text with
//   an id made from the block's own id. Everybody creates the very same Yjs
//   item, and Yjs takes the same item as one.
// - A block somebody has just created (Enter) gets its text with it, before
//   anybody else can see the block. That is the usual case, and the first way
//   costs a Yjs client per block.
// Nothing is written by opening a document or moving the caret. An empty text
// in a block is what y-tiptap leaves behind when a paragraph is emptied.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";

type Sync = {
  doc: Y.Doc;
  type: Y.XmlFragment;
  isChangeOrigin?: boolean;
  addToHistory?: boolean;
  snapshot?: unknown;
  prevSnapshot?: unknown;
  binding?: { mapping: Map<unknown, unknown>; mux: (run: () => void) => void } | null;
};
// The text of a block this window made belongs to the same undo step as the
// block: undo keeps a block that still holds something. That of any other
// block is no step: undoing the own letters must not take a text away others
// write in.
function write(sync: Sync, block: Y.XmlElement, run: (transaction: Y.Transaction) => void) {
  const own = block._item!.id.client === sync.doc.clientID;
  sync.doc.transact((transaction) => {
    if (own) transaction.meta.set("addToHistory", sync.addToHistory);
    run(transaction);
  }, own ? ySyncPluginKey : "sharedText");
}

function syncOf(state: EditorState) {
  const sync = ySyncPluginKey.getState(state) as Sync | undefined;
  return sync?.binding && !sync.isChangeOrigin && !sync.snapshot && !sync.prevSnapshot ? { ...sync, binding: sync.binding } : null;
}

// The Yjs element of the empty block the caret is in, when it has no text yet.
function emptyBlock(state: EditorState, sync: NonNullable<ReturnType<typeof syncOf>>) {
  const { $from, empty } = state.selection;
  const block: PMNode = $from.parent;
  if (!empty || !block.isTextblock || block.content.size) return null;
  let element: Y.XmlFragment = sync.type;
  for (let depth = 0; depth < $from.depth; depth++) {
    const child: unknown = element.length > $from.index(depth) ? element.get($from.index(depth)) : null;
    if (!(child instanceof Y.XmlElement)) return null;
    element = child;
  }
  // The same block on both sides, or nothing is done.
  return element instanceof Y.XmlElement && element._item && !element.length && sync.binding.mapping.get(element) === block ? element : null;
}

// A Yjs client id for the text of the block `id`: the same everywhere, spread
// over all 53 bits Yjs can store (cyrb53).
export function textClient({ client, clock }: Y.ID) {
  let a = 0xdeadbeef,
    b = 0x41c6ce57;
  for (const char of `${client}:${clock}`) {
    a = Math.imul(a ^ char.charCodeAt(0), 2654435761);
    b = Math.imul(b ^ char.charCodeAt(0), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

// Without neighbours, so that nothing in it depends on who creates it. An
// earlier text of the block that is gone counts in the clock.
function addSameText(transaction: Y.Transaction, block: Y.XmlElement) {
  const client = textClient(block._item!.id);
  const id = Y.createID(client, Y.getState(transaction.doc.store, client));
  new Y.Item(id, null, null, null, null, block, null, new Y.ContentType(new Y.XmlText())).integrate(transaction, 0);
}

export const SharedText = Extension.create({
  name: "sharedText",
  // Before the collaboration (1000): its first letter needs the text there.
  priority: 1001,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("sharedText"),
        view: () => ({
          update(view, before) {
            if (view.state.doc === before.doc) return;
            const sync = syncOf(view.state);
            if (!sync) return;
            created.set(sync.doc, Y.getState(sync.doc.store, sync.doc.clientID));
            const block = emptyBlock(before, sync);
            // The binding must not take this for a change of someone else.
            if (block) sync.binding.mux(() => write(sync, block, (transaction) => addSameText(transaction, block)));
          },
        }),
      }),
    ];
  },
});
// From which clock on this window's items come from the change at hand.
const created = new WeakMap<Y.Doc, number>();

// After the collaboration wrote the change: the text for a new empty block.
export const NewBlockText = Extension.create({
  name: "newBlockText",
  priority: 999,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("newBlockText"),
        view: () => ({
          update(view, before) {
            if (view.state.doc === before.doc) return;
            const sync = syncOf(view.state);
            if (!sync) return;
            const since = created.get(sync.doc) ?? Infinity;
            created.delete(sync.doc);
            const block = emptyBlock(view.state, sync);
            const id = block?._item?.id;
            if (block && id?.client === sync.doc.clientID && id.clock >= since)
              sync.binding.mux(() => write(sync, block, () => block.insert(0, [new Y.XmlText()])));
          },
        }),
      }),
    ];
  },
});
