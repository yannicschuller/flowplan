// A place in the text kept while a dialog, a menu or an upload is open.
//
// A position is a number that every change moves. Kept as such it points to
// other text once someone writes above it – and a change of someone else
// replaces the whole document in ProseMirror, so mapping it does not help
// either. What stays open therefore holds a Yjs position (a range of text)
// or the node's Yjs element (lib/node-target.ts) and asks where it is now.
// tests/held-positions.test.ts lists the few places that keep a number.
import type { EditorState } from "@tiptap/pm/state";
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { nodeTargetPosition, openedNode, type OpenedNode } from "./node-target";
import { positionAlive } from "./remote-selection";

export type Range = { from: number; to: number };
export type HeldRange = Range & { anchors: { from: Y.RelativePosition; to: Y.RelativePosition } | null };

type SyncState = {
  doc: Y.Doc;
  type: Y.XmlFragment;
  binding?: { mapping: Parameters<typeof relativePositionToAbsolutePosition>[3] } | null;
  snapshot?: unknown;
  prevSnapshot?: unknown;
};
function syncOf(state: EditorState) {
  const sync = ySyncPluginKey.getState(state) as SyncState | undefined;
  return sync?.binding?.mapping.size && !sync.snapshot && !sync.prevSnapshot ? { ...sync, mapping: sync.binding.mapping } : null;
}

export function holdRange(state: EditorState, { from, to }: Range = state.selection): HeldRange {
  const sync = syncOf(state);
  let anchors: HeldRange["anchors"] = null;
  if (sync)
    try {
      const at = (pos: number) => absolutePositionToRelativePosition(pos, sync.type, sync.mapping) as Y.RelativePosition;
      anchors = { from: at(from), to: at(to) };
    } catch {}
  return { from, to, anchors };
}
// Where the range is now; null when the text around it is gone.
export function heldRange(state: EditorState, held: HeldRange): Range | null {
  const size = state.doc.content.size;
  const sync = held.anchors && syncOf(state);
  if (!held.anchors || !sync) return held.to <= size ? { from: held.from, to: held.to } : null;
  if (!positionAlive(sync.doc, held.anchors.from) || !positionAlive(sync.doc, held.anchors.to)) return null;
  try {
    const at = (anchor: Y.RelativePosition) => relativePositionToAbsolutePosition(sync.doc, sync.type, anchor, sync.mapping);
    const from = at(held.anchors.from),
      to = at(held.anchors.to);
    return from === null || to === null || to < from || to > size ? null : { from, to };
  } catch {
    return null;
  }
}

export type HeldNode = OpenedNode;
export const holdNode = (state: EditorState, pos: number): HeldNode | null => openedNode(state, { getPos: () => pos });
// Where the node is now; undefined when it is gone.
export const heldNode = (state: EditorState, held: HeldNode | null) => (held ? nodeTargetPosition(state, {}, held) : undefined);
