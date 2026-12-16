// The text the writing assistant works on, while its panel is open: marked
// in the editor (the selection itself is gone once the panel's field has the
// focus) and followed through every change – local edits through the
// transaction's mapping, changes of others through Yjs positions (a remote
// change replaces the whole document in ProseMirror, a mapping would lose
// the place). The answer is inserted where the range is then.
import { z } from "zod";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { liveBinding, toAbsolute, toRelative } from "./yjs-positions";

type Target = { from: number; to: number; rel: { from: Y.RelativePosition; to: Y.RelativePosition } | null };
const key = new PluginKey<Target | null>("flowplanAiTarget");

function relative(state: EditorState, from: number, to: number) {
  const binding = liveBinding(state);
  if (!binding) return null;
  const start = toRelative(binding, from),
    end = toRelative(binding, to);
  return start && end ? { from: start, to: end } : null;
}
function absolute(state: EditorState, rel: Target["rel"]) {
  const binding = liveBinding(state);
  if (!binding || !rel) return null;
  const from = toAbsolute(binding, rel.from),
    to = toAbsolute(binding, rel.to);
  return from === null || to === null ? null : { from: Math.min(from, to), to: Math.max(from, to) };
}
const clamp = (state: EditorState, target: Target): Target => {
  const size = state.doc.content.size;
  const from = Math.max(0, Math.min(target.from, size));
  return { ...target, from, to: Math.max(from, Math.min(target.to, size)) };
};

export const aiTargetPlugin = new Plugin<Target | null>({
  key,
  state: {
    init: () => null,
    apply(tr: Transaction, value, oldState, newState) {
      const meta = z.union([z.object({ clear: z.literal(true) }), z.object({ set: z.object({ from: z.number(), to: z.number() }) })]).safeParse(tr.getMeta(key)).data;
      if (meta && "clear" in meta) return null;
      if (meta && "set" in meta) return clamp(newState, { ...meta.set, rel: relative(oldState, meta.set.from, meta.set.to) });
      if (!value || !tr.docChanged) return value;
      // Changes of others: back from the Yjs positions.
      if ((z.object({ isChangeOrigin: z.boolean().optional() }).safeParse(tr.getMeta(ySyncPluginKey)).data)?.isChangeOrigin) {
        const back = absolute(oldState, value.rel);
        if (back) return clamp(newState, { ...value, ...back });
      }
      return clamp(newState, { ...value, from: tr.mapping.map(value.from, -1), to: tr.mapping.map(value.to, 1) });
    },
  },
  props: {
    decorations(state) {
      const target = key.getState(state);
      if (!target) return null;
      if (target.from < target.to) return DecorationSet.create(state.doc, [Decoration.inline(target.from, target.to, { class: "ai-target" })]);
      const $pos = state.doc.resolve(target.from);
      if ($pos.depth === 0) return null;
      return DecorationSet.create(state.doc, [Decoration.node($pos.before(), $pos.after(), { class: "ai-target-line" })]);
    },
  },
});

export function setAiTarget(view: EditorView, range: { from: number; to: number } | null) {
  if (!view.state.plugins.includes(aiTargetPlugin)) return;
  view.dispatch(view.state.tr.setMeta(key, range ? { set: range } : { clear: true }).setMeta("addToHistory", false));
}
export function aiTarget(state: EditorState): { from: number; to: number } | null {
  const target = key.getState(state);
  if (!target) return null;
  // Yjs positions where they resolve (the most robust), else the mapped ones.
  const back = absolute(state, target.rel);
  return back && back.to <= state.doc.content.size ? back : { from: target.from, to: target.to };
}
