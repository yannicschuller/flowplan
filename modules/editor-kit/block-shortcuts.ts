import { z } from "zod";
import { prefersReducedMotion } from "@/modules/ui/motion";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Extension, type Editor } from "@tiptap/core";
import {
  adjacentBlockTarget,
  BLOCK_SELECTION_META,
  changeBlocks,
  selectedDocumentBlock,
} from "@/modules/document-model/document-blocks";
import { BLOCK_MOVE_META } from "@/modules/document-model/comment-positions";
import { foldedBlockPositions } from "@/modules/editor-kit/heading-folds-plugin";
export function applyBlockChange(editor: Editor, transaction: Transaction) {
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  const slide = prepareSlide(editor, transaction);
  editor.view.dispatch(transaction);
  slide?.();
  undo?.stopCapturing();
}
// Moved blocks glide from their old to their new place and neighbours make
// room smoothly. Web Animations change no DOM attributes, so the editor
// and collaboration never see them.
function prepareSlide(editor: Editor, transaction: Transaction) {
  const move = z.object({ from: z.number(), to: z.number() }).safeParse(transaction.getMeta(BLOCK_MOVE_META)).data;
  const root = editor.view.dom;
  if (
    !move ||
    typeof root.animate !== "function" ||
    prefersReducedMotion()
  )
    return null;
  const base = () => root.getBoundingClientRect();
  const place = (el: Element, origin: DOMRect) => {
    const r = el.getBoundingClientRect();
    return { x: r.left - origin.left, y: r.top - origin.top };
  };
  const before = base(),
    moved: { x: number; y: number }[] = [];
  editor.state.doc.nodesBetween(move.from, move.to, (node, pos) => {
    if (pos >= move.from && pos + node.nodeSize <= move.to) {
      const el = editor.view.nodeDOM(pos);
      if (el instanceof HTMLElement) moved.push(place(el, before));
      return false;
    }
    return true;
  });
  const neighbours = new Map<Element, { x: number; y: number }>();
  for (const el of root.children) neighbours.set(el, place(el, before));
  return () => {
    const after = base(),
      movedEls = new Set<Element>();
    const easing = "cubic-bezier(0.2, 0.8, 0.2, 1)";
    (
      z.array(z.number()).safeParse(transaction.getMeta(BLOCK_SELECTION_META)).data
    )?.forEach((pos, i) => {
      const el = editor.view.nodeDOM(pos),
        from = moved[i];
      if (!(el instanceof HTMLElement) || !from) return;
      movedEls.add(el);
      const to = place(el, after);
      el.animate(
        [
          {
            transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)`,
            boxShadow: "0 12px 28px #1424442e",
            position: "relative",
            zIndex: 5,
          },
          { transform: "none", boxShadow: "0 0 0 transparent" },
        ],
        { duration: 340, easing },
      );
    });
    for (const [el, from] of neighbours) {
      if (!el.isConnected || movedEls.has(el)) continue;
      const to = place(el, after),
        dx = from.x - to.x,
        dy = from.y - to.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        { duration: 240, easing },
      );
    }
  };
}
export function moveSelectedBlock(editor: Editor | null, direction: -1 | 1) {
  if (!editor?.isEditable) return false;
  const block = selectedDocumentBlock(editor.state);
  if (!block) return false;
  // A folded heading moves with its hidden section.
  const positions = foldedBlockPositions(editor.state, [block.pos]);
  try {
    const target = adjacentBlockTarget(editor.state, positions, direction);
    if (target === undefined) return false;
    const { selection } = editor.state;
    const tr = changeBlocks(editor.state, positions, "move", target);
    // The caret stays where it was in the moved text, so the next press
    // moves the block on and typing goes on there (#467).
    const moved = (z.array(z.number()).safeParse(tr.getMeta(BLOCK_SELECTION_META)).data)?.[0];
    if (selection instanceof TextSelection && moved !== undefined) {
      const from = moved + selection.from - block.pos,
        to = moved + selection.to - block.pos;
      if (to <= tr.doc.content.size) {
        const $from = tr.doc.resolve(from),
          $to = tr.doc.resolve(to);
        if ($from.parent.inlineContent && $to.parent.inlineContent)
          tr.setSelection(TextSelection.between($from, $to));
      }
    }
    applyBlockChange(editor, tr);
    editor.commands.focus();
    return true;
  } catch {
    return false;
  }
}
// ⌘D / Ctrl+D (#238): a copy of the block with the caret right after it
// (a folded heading with its hidden section); the caret stays in the
// original. Not for blocks with linked databases (guest editors refuse
// copying them, modules/documents/ui/document-block-controls.tsx).
export function duplicateSelectedBlock(editor: Editor | null) {
  if (!editor?.isEditable) return false;
  const block = selectedDocumentBlock(editor.state);
  if (!block) return false;
  const positions = foldedBlockPositions(editor.state, [block.pos]);
  try {
    const { selection } = editor.state;
    const tr = changeBlocks(editor.state, positions, "duplicate");
    // The caret where it was (the copy comes after it).
    tr.setSelection(selection.map(tr.doc, tr.mapping)).setMeta(BLOCK_SELECTION_META, []);
    applyBlockChange(editor, tr);
    return true;
  } catch {
    return false;
  }
}
export const BlockShortcuts = Extension.create({
  name: "blockShortcuts",
  addKeyboardShortcuts() {
    return {
      // Native document navigation can leave an atom selected in contenteditable.
      "Mod-Home": () => this.editor.commands.focus("start"),
      "Mod-End": () => this.editor.commands.focus("end"),
      "Mod-Shift-ArrowUp": () => moveSelectedBlock(this.editor, -1),
      "Mod-Shift-ArrowDown": () => moveSelectedBlock(this.editor, 1),
      "Mod-d": () => duplicateSelectedBlock(this.editor),
    };
  },
});

// A new line starts as plain text: bold, colours, highlights, super- and
// subscript do not carry over from the line above (Enter and Shift+Enter).
// The block itself behaves as before: lists and tasks continue with a new
// item, a heading is followed by a normal paragraph.
export const PlainNewLine = Extension.create({
  name: "plainNewLine",
  addProseMirrorPlugins() {
    let enter = false;
    return [
      new Plugin({
        props: {
          handleKeyDown(_view, event) {
            enter =
              event.key === "Enter" &&
              !event.isComposing &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey;
            return false;
          },
        },
        appendTransaction(transactions, _old, state) {
          if (!enter || !transactions.some((tr) => tr.docChanged)) return null;
          enter = false;
          const { empty, $from } = state.selection;
          const lineStart =
            $from.parentOffset === 0 ||
            $from.nodeBefore?.type.name === "hardBreak";
          if (!empty || !lineStart || !$from.parent.isTextblock) return null;
          return state.tr.setStoredMarks([]);
        },
      }),
    ];
  },
});
