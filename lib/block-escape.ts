// Escape in the text chooses the block with the caret (components/
// document-block-controls.tsx, #237). Two things around it belong to who is
// writing:
// – Escape right behind a "/", ":" or "#" word just typed is meant for the
//   menu that word opened, also when the menu has closed by itself because
//   nothing matched: that Escape changes nothing, the next one chooses.
// – Whoever types on with a block chosen writes at its end.
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { blockRange } from "./document-blocks";

// The "/" menu opens anywhere, emojis and tags after a space or bracket.
const SUGGESTION = /(?:\/|(?:^|[\s\p{Ps}\p{Pi}"'])[:#])[^\s]{1,40}$/u;

export function behindSuggestion(state: EditorState) {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  return SUGGESTION.test($from.parent.textBetween(Math.max(0, $from.parentOffset - 60), $from.parentOffset, "\n", "\n"));
}

// Where the caret stands from typing; null once it was moved.
export const blockEscapeKey = new PluginKey<number | null>("blockSelectionEscape");

// `choose` chooses the block with the caret (false: there is none).
export function escapeChoosesBlock(choose: (view: EditorView) => boolean) {
  // The text at the last Escape and at the one before it, whoever took them.
  let now: unknown = null,
    before: unknown = null;
  return new Plugin<number | null>({
    key: blockEscapeKey,
    state: {
      init: () => null,
      apply: (tr, value, old) => {
        const theirs = (tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin;
        if (tr.docChanged && !theirs) return tr.selection.from;
        // Somebody else's change moves the caret, not its reader.
        const stays = value === old.selection.from && (tr.docChanged || tr.selection.from === value);
        return stays ? tr.selection.from : null;
      },
    },
    props: {
      // Before every handleKeyDown, so also for an Escape a menu takes.
      handleDOMEvents: {
        keydown(view, event) {
          if (event.key !== "Escape") return false;
          before = now;
          now = view.state.doc;
          return false;
        },
      },
      handleKeyDown(view, event) {
        if (event.key !== "Escape" || event.isComposing || event.shiftKey) return false;
        const { state } = view;
        if (before !== state.doc && blockEscapeKey.getState(state) === state.selection.from && behindSuggestion(state)) return true;
        return choose(view);
      },
    },
  });
}

// A key that writes something, not a shortcut. AltGr counts as Ctrl and Alt
// on Windows; on a Mac ⌥ writes signs such as "@" and "[".
export function writesText(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey"> & { getModifierState?: (key: string) => boolean }) {
  // An accent or an input method: the character comes later.
  if (event.key === "Dead" || event.key === "Process") return true;
  if ([...event.key].length !== 1) return false;
  if (event.getModifierState?.("AltGraph")) return true;
  return !event.ctrlKey && !event.metaKey && (!event.altKey || /[!-/:-@[-`{-~€]/.test(event.key));
}

// Where writing goes on with these blocks chosen: the end of the line that
// was written in, else the end of their last text the reader can see.
export function writingPlace(state: EditorState, positions: number[], visible: (pos: number) => boolean = () => true): number | null {
  let range;
  try {
    range = blockRange(state.doc, positions);
  } catch {
    return null;
  }
  const { $head } = state.selection;
  if ($head.parent.isTextblock && $head.pos > range.from && $head.pos < range.to && visible($head.end())) return $head.end();
  let place: number | null = null;
  state.doc.nodesBetween(range.from, range.to, (node, pos) => {
    if (!node.isTextblock) return true;
    const end = pos + 1 + node.content.size;
    if (visible(end)) place = end;
    return false;
  });
  return place;
}

// The caret there, with the focus, at once: called from the key press, so
// the browser writes that very key into the text.
export function writeAt(view: EditorView, place: number) {
  (view.dom as HTMLElement).focus({ preventScroll: true });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, place)).scrollIntoView());
  view.focus();
}
