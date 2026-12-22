// Content after what is selected, never in its place: a file just inserted
// stays selected as a block, and insertContent() would replace it.
import type { Content, Editor } from "@tiptap/core";

export function insertBelow(editor: Editor, content: Content) {
  return editor.chain().focus().insertContentAt(editor.state.selection.to, content).run();
}
