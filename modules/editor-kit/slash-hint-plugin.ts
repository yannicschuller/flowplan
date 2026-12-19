// "Type to search" after a typed "/" while nothing follows it (Notion's
// hint in the line): a widget decoration, never part of the document. The
// editor sets its place while the slash menu is open with an empty query
// (modules/screens/ui/editor.tsx) and clears it otherwise.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { z } from "zod";

const slashHintKey = new PluginKey<number | null>("slashHint");
const hintMeta = z.object({ pos: z.number().int().nonnegative().nullable() });

export const SlashHint = Extension.create<{ label: () => string }>({
  name: "slashHint",
  addOptions() {
    return { label: () => "Type to search" };
  },
  addProseMirrorPlugins() {
    const label = this.options.label;
    return [
      new Plugin<number | null>({
        key: slashHintKey,
        state: {
          init: () => null,
          apply(tr, value) {
            const meta = hintMeta.safeParse(tr.getMeta(slashHintKey));
            if (meta.success) return meta.data.pos;
            if (value === null || !tr.docChanged) return value;
            // The "/" goes in at this place right after the menu opened: the
            // place stays before it.
            return tr.mapping.map(value, -1);
          },
        },
        props: {
          decorations(state: EditorState) {
            // The place of the "/": the hint follows it, once it is in the text.
            const slashAt = slashHintKey.getState(state);
            if (slashAt === null || slashAt === undefined || slashAt + 1 > state.doc.content.size) return null;
            if (state.doc.textBetween(slashAt, slashAt + 1) !== "/") return null;
            const pos = slashAt + 1;
            return DecorationSet.create(state.doc, [
              Decoration.widget(
                pos,
                () => {
                  const span = document.createElement("span");
                  span.className = "slash-hint";
                  span.setAttribute("aria-hidden", "true");
                  span.contentEditable = "false";
                  span.textContent = label();
                  return span;
                },
                { side: 1, key: `slash-hint-${label()}` },
              ),
            ]);
          },
        },
      }),
    ];
  },
});

// Shows the hint after the "/" at `pos`, or hides it (null).
export function showSlashHint(view: EditorView, pos: number | null) {
  if (view.isDestroyed || (slashHintKey.getState(view.state) ?? null) === pos) return;
  view.dispatch(view.state.tr.setMeta(slashHintKey, { pos }).setMeta("addToHistory", false));
}
