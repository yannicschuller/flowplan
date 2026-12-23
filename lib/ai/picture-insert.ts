// The AI's answer about an image (#1536) as blocks of the document, below
// that image: one transaction, so one undo step and one change for everybody
// who has the page open.
import { Fragment, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import { Selection, type EditorState, type Transaction } from "@tiptap/pm/state";

// Recognised text exactly as it is – nothing in it becomes formatting or a
// link: a paragraph per block, a line break per line.
export function plainTextBlocks(schema: Schema, text: string): Fragment {
  const { paragraph, hardBreak } = schema.nodes;
  return Fragment.from(
    text
      .split(/\n{2,}/)
      .filter((block) => block.trim())
      .map((block) => {
        const lines = block.split("\n").filter((line) => line.trim());
        const inline = lines.flatMap((line, i): ProseMirrorNode[] => [...(i ? [hardBreak ? hardBreak.create() : schema.text(" ")] : []), schema.text(line.trimEnd())]);
        return paragraph.create(null, inline);
      }),
  );
}

export const diagramBlock = (schema: Schema, source: string) => Fragment.from(schema.nodes.mermaidBlock.create({ source }));

// Right below the node at `pos`; where its container takes no such blocks,
// below the container. Null when there is nothing to insert. `reveal`: the
// caret goes behind the new blocks, scrolled into view.
export function insertBelowNode(state: EditorState, pos: number, blocks: Fragment, reveal = true): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || !blocks.childCount) return null;
  let at = pos + node.nodeSize;
  for (let $at = state.doc.resolve(at); ; $at = state.doc.resolve(at)) {
    if ($at.parent.canReplace($at.index(), $at.index(), blocks)) break;
    if ($at.depth === 0) return null;
    at = $at.after();
  }
  const tr = state.tr.insert(at, blocks);
  if (!reveal) return tr;
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at + blocks.size, tr.doc.content.size)), -1));
  return tr.scrollIntoView();
}
