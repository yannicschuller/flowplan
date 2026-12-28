// The page's or record's title is the main heading; a document's own
// headings come below it. For screen readers they are one level lower than
// written ("Überschrift 1" is level 2), so a text starting with a level 1
// heading does not give the page a second main heading. Only how it is
// shown: the stored document, exports and what is copied keep their levels.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const below = (level: number) => String(Math.min(level + 1, 6));

const levelsKey = new PluginKey<DecorationSet>("headingLevels");
export function headingLevels(doc: PMNode) {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") decorations.push(Decoration.node(pos, pos + node.nodeSize, { "aria-level": below(Number(node.attrs.level) || 1) }));
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, decorations);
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

// The same for a document shown without the editor (components/read-only-document.tsx).
export function applyHeadingLevels(root: HTMLElement) {
  for (const heading of root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")) heading.setAttribute("aria-level", below(Number(heading.tagName.slice(1))));
}
