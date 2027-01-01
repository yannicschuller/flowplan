// A mentioned person is a button for the card while the text is only read
// (components/person-mentions.ts); in a text being written it is none.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export function personButtons(doc: PMNode, people: ReadonlySet<string>, attributes: Record<string, string>) {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "mention" && people.has(String(node.attrs.userId))) found.push(Decoration.node(pos, pos + node.nodeSize, attributes));
  });
  return DecorationSet.create(doc, found);
}

export const PersonMentionButtons = Extension.create<{ people: () => ReadonlySet<string>; attributes: Record<string, string> }>({
  name: "personMentionButtons",
  addOptions: () => ({ people: () => new Set<string>(), attributes: {} }),
  addProseMirrorPlugins() {
    const { editor } = this;
    const { people, attributes } = this.options;
    let last: { doc: PMNode; known: ReadonlySet<string>; buttons: DecorationSet } | null = null;
    return [
      new Plugin({
        props: {
          // Asked for again when reading mode goes on or off.
          decorations: (state) => {
            if (editor.isEditable) return null;
            const known = people();
            if (last?.doc !== state.doc || last.known !== known) last = { doc: state.doc, known, buttons: personButtons(state.doc, known, attributes) };
            return last.buttons;
          },
        },
      }),
    ];
  },
});
