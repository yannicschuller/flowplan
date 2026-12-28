// Tiptap's commands where they lose content, set right for every menu,
// shortcut and dialog that uses them (instead of each caller guarding
// itself):
// - insertContent() put its content in the place of a selected block. An
//   image, a file or a drawing just inserted stays selected, so the next
//   thing inserted replaced it. It goes below the block now.
// - clearNodes() ("Turn into", ⌫ in the first block) lifted text out of a
//   toggle, which dropped the toggle's title, and left the line breaks of
//   code as raw characters nothing but the editor shows as breaks.
import { Extension } from "@tiptap/core";
import { NodeSelection, type Transaction } from "@tiptap/pm/state";
import { liftTarget } from "@tiptap/pm/transform";

// Whether lifting blocks from `depth` to `target` leaves a block with a
// title of its own.
const KEEPS = ["toggle"];

function clearBlocks(tr: Transaction) {
  const start = tr.mapping.maps.length;
  for (const { $from, $to } of tr.selection.ranges) {
    const range = () => {
      const mapping = tr.mapping.slice(start);
      return { from: mapping.map($from.pos), to: mapping.map($to.pos) };
    };
    const { from, to } = range();
    const codes: number[] = [];
    let sweeps = 1;
    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.spec.code) codes.push(pos);
      sweeps = Math.max(sweeps, tr.doc.resolve(pos).depth + 1);
    });
    const before = tr.mapping.maps.length;
    for (const code of codes) {
      const pos = tr.mapping.slice(before).map(code);
      tr.setBlockType(pos + 1, pos + 1, tr.doc.type.schema.nodes.paragraph);
    }
    for (let sweep = 0; sweep < sweeps; sweep++) {
      const doc = tr.doc,
        maps = tr.mapping.maps.length,
        now = range();
      doc.nodesBetween(now.from, now.to, (node, pos) => {
        if (node.isText) return;
        const mapping = tr.mapping.slice(maps);
        const $a = tr.doc.resolve(mapping.map(pos)),
          $b = tr.doc.resolve(mapping.map(pos + node.nodeSize));
        const blocks = $a.blockRange($b);
        if (!blocks) return;
        const depth = liftTarget(blocks);
        if (node.isTextblock) {
          const type = $a.parent.contentMatchAt($a.index()).defaultType;
          const target = tr.doc.nodeAt(blocks.start);
          if (type && target && !target.hasMarkup(type) && type.validContent(target.content)) tr.setNodeMarkup(blocks.start, type);
        }
        if (depth === null) return;
        for (let d = blocks.depth; d > depth; d--) if (KEEPS.includes(blocks.$from.node(d).type.name)) return;
        tr.lift(blocks, depth);
      });
      if (tr.doc.eq(doc)) break;
    }
  }
}

export const SafeCommands = Extension.create({
  name: "safeCommands",
  addCommands() {
    return {
      insertContent:
        (value, options) =>
        ({ tr, commands }) => {
          const { selection } = tr;
          const below = selection instanceof NodeSelection && selection.node.isBlock;
          return commands.insertContentAt(below ? selection.to : { from: selection.from, to: selection.to }, value, options);
        },
      clearNodes:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) clearBlocks(tr);
          return true;
        },
    };
  },
});
