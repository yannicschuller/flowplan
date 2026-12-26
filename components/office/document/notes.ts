// Footnotes. Their text is a part of the file of its own; the library shows
// it at the foot of the page and lets it be changed there.
import { oneStep } from "./shared";
import { inNote, type DocCore, type DocView } from "./view";

type NoteAddress = { kind: "entity"; entityType: "footnote"; noteId: string };
export type NotesApi = { footnotes: { insert: (input: { type: "footnote"; content: string }) => { success: boolean }; remove: (input: { target: NoteAddress }) => { success: boolean } } };
type Tree = { nodesBetween: (from: number, to: number, each: (node: { type: { name: string }; attrs: { id?: string | number } }) => void) => void; textBetween: (from: number, to: number) => string; content: { size: number } };

// Behind the caret; of a selection, behind its end.
export function insertNote(view: DocView, text: string) {
  const core = view.core();
  const { empty, to } = core.state.selection;
  if (!empty) core.commands.setTextSelection({ from: to, to });
  return oneStep(core, () => core.doc.footnotes.insert({ type: "footnote", content: text }).success);
}
// The note being written, or the one whose mark is beside the caret or in the
// selection.
export function noteAt(core: DocCore): string | null {
  if (inNote(core)) {
    const { storyType, noteId } = core.presentationEditor!.getActiveStoryLocator!()!;
    return storyType === "footnote" ? (noteId ?? null) : null;
  }
  const { selection, doc } = core.state,
    tree = doc as unknown as Tree;
  // The mark is in a run of its own: two borders on the way there.
  for (const [from, to] of selection.empty ? [[Math.max(0, selection.from - 3), selection.from], [selection.from, Math.min(tree.content.size, selection.from + 3)]] : [[selection.from, selection.to]]) {
    let found: string | null = null;
    if (selection.empty && tree.textBetween(from, to)) continue;
    tree.nodesBetween(from, to, ({ type, attrs }) => {
      if (type.name === "footnoteReference" && attrs.id !== undefined) found = String(attrs.id);
    });
    if (found) return found;
  }
  return null;
}
export function removeNote(view: DocView, noteId: string) {
  const core = view.core();
  core.presentationEditor?.exitActiveStorySurface?.();
  return oneStep(core, () => core.doc.footnotes.remove({ target: { kind: "entity", entityType: "footnote", noteId } }).success);
}
