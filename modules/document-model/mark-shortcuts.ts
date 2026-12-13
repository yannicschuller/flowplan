// The Markdown shortcuts for inline formatting – **bold**, *italic*,
// _italic_, `code`, ~~strike~~, ==highlight== – with Android's on-screen
// keyboards, and formatting a selection from the menu (#918).
//
// 1. The closing delimiter with what follows it. Tiptap's rules match only
//    when the typed text ends with the closing delimiter. Gboard often hands
//    over the delimiter together with the next character ("`," or "* ") –
//    in one insertion, or as the end of a composition – and the rule did not
//    match: the line stayed literal ("sometimes it works"). Such an input is
//    split: the part up to the delimiter goes through the rules, the rest is
//    typed after it.
// 2. The end of the mark. After a rule the mark is inclusive at its end, and
//    only the stored marks (empty) keep the next letters out of it. Android
//    loses them: the keyboard takes the word before the caret back into its
//    composition (the letters then arrive inside the formatted element of
//    the page), or a selection update from the browser clears them – and
//    everything typed after the closing delimiter was formatted up to the
//    end of the line. The text typed right after a rule's mark now stays
//    without it while it is typed on at its end – until the caret leaves the
//    line, the text is changed elsewhere, or the mark is switched on again on
//    purpose (Mod-B, the menu).
// 3. Formatting a selection that starts or ends with spaces (as a double tap
//    or long press often selects a word with its space) formats only the
//    text: the spaces at both ends stay outside, and the selection shrinks
//    to the formatted text, so that the button shows the format as on and
//    switches it off again.
import { Extension } from "@tiptap/core";
import type { Mark, MarkType, Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";

// The characters that close an inline Markdown mark.
const DELIMITER = "*_`~=";
// What may come with the closing delimiter in one input: spaces and the
// punctuation that follows a word.
const TAIL = /[  .,;:!?)\]}"'’”»…]+$/u;

// "`," → { head: "`", tail: "," }; "damn* " → { head: "damn*", tail: " " }.
// Null when the text does not end with a delimiter and such a tail.
export function splitClosingDelimiter(text: string): { head: string; tail: string } | null {
  const tail = TAIL.exec(text)?.[0];
  if (!tail) return null;
  const head = text.slice(0, -tail.length);
  if (!head || !DELIMITER.includes(head[head.length - 1])) return null;
  return { head, tail };
}

// The part of a selected text the formatting is for: without the spaces at
// both ends. Offsets into the text; null when nothing changes (no spaces at
// the ends, or only spaces).
const SPACE = /[ \t  -   　]/u;
export function trimmedRange(text: string): { start: number; end: number } | null {
  let start = 0;
  let end = text.length;
  while (start < end && SPACE.test(text[start])) start++;
  while (end > start && SPACE.test(text[end - 1])) end--;
  if (start === end || (start === 0 && end === text.length)) return null;
  return { start, end };
}

// The marks a selection is trimmed for.
export const TRIMMED_MARKS = ["bold", "italic", "strike", "code", "underline", "highlight"];

// Runs Tiptap's input rules (a plugin per extension with rules) on a text
// typed into from–to, as if it had been typed.
function runRules(view: EditorView, from: number, to: number, text: string) {
  const deflt = () => view.state.tr.insertText(text, from, to);
  return view.state.plugins.some((plugin) => {
    const handler = plugin.spec.isInputRules ? plugin.props.handleTextInput : undefined;
    return !!handler?.call(plugin, view, from, to, text, deflt);
  });
}

// --- 2. The end of a rule's mark -------------------------------------------

type Exit = { from: number; pos: number; types: MarkType[] };
export const markExitKey = new PluginKey<Exit | null>("markExit");

// The marks a rule's transaction ended at the caret.
function ruleMarks(tr: Transaction): MarkType[] {
  const { selection } = tr;
  if (!selection.empty) return [];
  const types: MarkType[] = [];
  tr.steps.forEach((step, index) => {
    if (!(step instanceof AddMarkStep)) return;
    const end = tr.mapping.slice(index + 1).map(step.to);
    if (end === selection.head && step.mark.type.spec.inclusive !== false) types.push(step.mark.type);
  });
  return types;
}

const inlineSlice = (step: ReplaceStep) => {
  const { slice } = step;
  if (slice.openStart || slice.openEnd) return false;
  let inline = true;
  slice.content.forEach((node) => {
    if (!node.isInline) inline = false;
  });
  return inline;
};

function nextExit(exit: Exit | null, tr: Transaction, state: EditorState): Exit | null {
  if (tr.getMeta("inputRule")) {
    const types = ruleMarks(tr);
    if (types.length) return { from: state.selection.head, pos: state.selection.head, types };
  }
  if (!exit) return null;
  // Switched on again on purpose (Mod-B, the menu).
  if (tr.storedMarksSet && tr.storedMarks?.some((mark) => exit.types.includes(mark.type))) return null;
  let { pos } = exit;
  if (tr.docChanged) {
    for (const step of tr.steps) {
      if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) continue;
      // Typed right at the end of the run: it grows. Any other change of
      // the text ends it.
      if (!(step instanceof ReplaceStep) || step.from !== pos || step.to !== pos || !inlineSlice(step)) return null;
      pos += step.slice.size;
    }
  }
  // The caret may wander inside the line – Android's keyboards move it
  // while they take a word back into their composition – but not leave it.
  const { selection } = state;
  const $pos = state.doc.resolve(pos);
  if (!selection.$from.sameParent($pos) || !selection.$to.sameParent($pos)) return null;
  return pos === exit.pos ? exit : { from: exit.from, pos, types: exit.types };
}

// Removes the rule's marks from the text typed after it.
function exitTransaction(state: EditorState, exit: Exit) {
  if (exit.pos <= exit.from) return null;
  let tr: Transaction | null = null;
  for (const type of exit.types) {
    if (!state.doc.rangeHasMark(exit.from, exit.pos, type)) continue;
    tr = (tr || state.tr).removeMark(exit.from, exit.pos, type);
  }
  if (tr) {
    const marks: readonly Mark[] = state.selection.$from.marks().filter((mark) => !exit.types.includes(mark.type));
    tr.setStoredMarks(marks);
  }
  return tr;
}

// --- 3. Formatting a selection --------------------------------------------

// Text positions in [from, to] without spaces at both ends.
function trimmedPositions(doc: PMNode, from: number, to: number) {
  const chars: number[] = [];
  let text = "";
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return true;
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + node.nodeSize);
    for (let at = start; at < end; at++) {
      chars.push(at);
      text += node.text![at - pos];
    }
    return false;
  });
  const range = trimmedRange(text);
  if (!range) return null;
  return { from: chars[range.start], to: chars[range.end - 1] + 1 };
}

function trimTransaction(trs: readonly Transaction[], state: EditorState) {
  if (trs.length !== 1) return null;
  const [tr] = trs;
  if (!tr.docChanged || tr.getMeta("inputRule") || tr.getMeta("paste") || tr.getMeta("uiEvent") || tr.getMeta("y-sync$")) return null;
  if (!tr.steps.every((step) => step instanceof AddMarkStep || step instanceof RemoveMarkStep)) return null;
  const { selection } = tr;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  const added = new Set<MarkType>();
  for (const step of tr.steps) if (step instanceof AddMarkStep && TRIMMED_MARKS.includes(step.mark.type.name)) added.add(step.mark.type);
  if (!added.size) return null;
  const range = trimmedPositions(state.doc, selection.from, selection.to);
  if (!range) return null;
  const out = state.tr;
  for (const type of added) {
    for (const [a, b] of [
      [selection.from, range.from],
      [range.to, selection.to],
    ]) {
      if (a < b && !tr.before.rangeHasMark(a, b, type)) out.removeMark(a, b, type);
    }
  }
  const anchor = selection.anchor <= selection.head ? range.from : range.to;
  const head = selection.anchor <= selection.head ? range.to : range.from;
  out.setSelection(TextSelection.create(out.doc, anchor, head));
  return out;
}

export const MarkShortcuts = Extension.create({
  name: "markShortcuts",
  addProseMirrorPlugins() {
    let current: EditorView | null = null;
    let inner = false;
    return [
      new Plugin<Exit | null>({
        key: markExitKey,
        state: {
          init: () => null,
          apply: (tr, exit, _old, state) => nextExit(exit, tr, state),
        },
        view(view) {
          current = view;
          return {
            destroy() {
              if (current === view) current = null;
            },
          };
        },
        appendTransaction(trs, _old, state) {
          const trimmed = trimTransaction(trs, state);
          if (trimmed) return trimmed;
          const exit = markExitKey.getState(state);
          // Not inside a composition: the keyboard's text stays as it is
          // until the word is committed.
          if (!exit || current?.composing) return null;
          return exitTransaction(state, exit);
        },
        props: {
          // 1. "` ," in one insertion: the rules see "`", then ", " follows.
          handleTextInput(view, from, to, text) {
            if (inner || view.composing) return false;
            const split = splitClosingDelimiter(text);
            if (!split) return false;
            inner = true;
            try {
              if (!runRules(view, from, to, split.head)) return false;
              const at = view.state.selection.from;
              const deflt = () => view.state.tr.insertText(split.tail, at, at);
              if (!view.someProp("handleTextInput", (f) => f(view, at, at, split.tail, deflt))) view.dispatch(deflt());
              return true;
            } finally {
              inner = false;
            }
          },
          handleDOMEvents: {
            compositionend(view, event) {
              const split = splitClosingDelimiter(event.data || "");
              // After Tiptap's own check at the end of a composition.
              setTimeout(() => {
                if (view.isDestroyed || view.composing) return;
                if (split) {
                  const { selection } = view.state;
                  const $cursor = selection instanceof TextSelection ? selection.$cursor : null;
                  const piece = split.head.slice(-1) + split.tail;
                  if ($cursor && $cursor.parentOffset >= piece.length && $cursor.parent.textBetween($cursor.parentOffset - piece.length, $cursor.parentOffset) === piece) {
                    // The delimiter typed anew over itself: the rules see
                    // the text up to it, the tail stays behind it.
                    const at = $cursor.pos - piece.length;
                    runRules(view, at, at + 1, split.head.slice(-1));
                  }
                }
                // Marks held back during the composition.
                const exit = markExitKey.getState(view.state);
                const tr = exit && exitTransaction(view.state, exit);
                if (tr) view.dispatch(tr);
              });
              return false;
            },
          },
        },
      }),
    ];
  },
});
