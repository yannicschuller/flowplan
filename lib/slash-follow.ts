// The "/…" word an open "/" menu belongs to, followed through every change
// – also of others writing above it (lib/held-position.ts); shared by the
// editors with the menu.
import type { EditorState } from "@tiptap/pm/state";
import { heldRange, holdRange, type HeldRange } from "./held-position";

export type SlashWord = { from: number; query: string; held?: HeldRange };

// The word now, or null when the caret left it, it broke off or it is no
// "/" word (any more): the menu closes.
export function followSlash(state: EditorState, word: SlashWord): SlashWord | null {
  const { selection, doc } = state;
  const from = word.held ? heldRange(state, word.held)?.from : word.from;
  if (from === undefined || !selection.empty || selection.from <= from) return null;
  if (doc.resolve(from).parent !== selection.$from.parent) return null;
  const text = doc.textBetween(from, selection.from, "\n", "\ufffc");
  if (!text.startsWith("/") || /[\n\ufffc]/.test(text) || text.length > 40) return null;
  const query = text.slice(1);
  // "/ " is a plain slash: a space right after it closes the menu.
  if (/^\s/.test(query)) return null;
  if (word.held && from === word.from && query === word.query) return word;
  // Held once the "/" is in the text (the menu opens right before it).
  return { from, query, held: word.held ?? holdRange(state, { from, to: from }) };
}
