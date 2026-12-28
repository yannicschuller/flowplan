// The page's or record's title is the main heading; a document's own
// headings come below it. For screen readers they are one level lower than
// written ("Überschrift 1" is level 2) when the text has level 1 headings, so
// the page gets no second main heading. A text that starts at level 2 already
// fits below the title: lowering it would leave a gap. Only how it is
// shown: the stored document, exports and what is copied keep their levels.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { below } from "./heading-levels-shown";

const levelsKey = new PluginKey<DecorationSet>("headingLevels");
export function headingLevels(doc: PMNode) {
  const headings: { pos: number; end: number; level: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") headings.push({ pos, end: pos + node.nodeSize, level: Number(node.attrs.level) || 1 });
    return !node.isTextblock;
  });
  if (!headings.some((h) => h.level === 1)) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    headings.map((h) => Decoration.node(h.pos, h.end, { "aria-level": below(h.level) })),
  );
}

export const HeadingLevels = Extension.create({
  name: "headingLevels",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: levelsKey,
        state: {
          init: (_config, state) => headingLevels(state.doc),
          apply: (tr, value) => (tr.docChanged ? headingLevels(tr.doc) : value),
        },
        props: { decorations: (state) => levelsKey.getState(state) },
      }),
    ];
  },
});
