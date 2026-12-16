// Positions that survive the changes of others: the editor's Yjs binding
// turns a ProseMirror position into a Yjs relative position and back (a
// remote change replaces whole blocks in ProseMirror, so a transaction's
// mapping would lose the place). Only while the binding is live – bound to
// content and not showing a snapshot of the version history. y-tiptap
// throws for a position its mapping does not cover (yet, or any more): that
// reads as "no position", and the caller falls back to its mapped one.
import type { EditorState } from "@tiptap/pm/state";
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import type * as Y from "yjs";

type Mapping = Parameters<typeof relativePositionToAbsolutePosition>[3];
export type LiveBinding = { doc: Y.Doc; type: Y.XmlFragment; mapping: Mapping; isChangeOrigin: boolean };

export function liveBinding(state: EditorState): LiveBinding | null {
  const sync = ySyncPluginKey.getState(state);
  if (!sync?.binding?.mapping.size || sync.snapshot || sync.prevSnapshot) return null;
  return { doc: sync.doc, type: sync.type, mapping: sync.binding.mapping, isChangeOrigin: !!sync.isChangeOrigin };
}

export function toRelative(binding: LiveBinding, pos: number): Y.RelativePosition | null {
  try {
    return absolutePositionToRelativePosition(pos, binding.type, binding.mapping);
  } catch {
    return null;
  }
}

export function toAbsolute(binding: LiveBinding, position: Y.RelativePosition): number | null {
  try {
    return relativePositionToAbsolutePosition(binding.doc, binding.type, position, binding.mapping);
  } catch {
    return null;
  }
}
