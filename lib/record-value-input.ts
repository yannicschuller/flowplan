// "{{Main settlement}}" typed in a record's text (#2006): with the closing
// braces it becomes the live value of that property of the same record
// (lib/record-value-node.ts), as if picked in the "@" menu.
//
// Only what is typed converts, in the tab where it is typed: nothing pasted,
// loaded or written by others. A name counts without regard to case and
// spaces; a name the person's properties do not have stays as written, so a
// hidden property reads like one that never existed. In the draft of a
// record template nothing converts (`record` answers null): there "{{…}}" is
// filled in once, when a record is made (lib/record-placeholders.ts).
//
// The conversion is an undo step of its own: undo right after it, by
// whatever way, gives the typed text back, and that text stays.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { insideOpenDollarMath } from "./math-dollars";
import { RECORD_VALUE, recordValueHref } from "./record-value-node";
import type { Field } from "./types";

// The record a text belongs to, with the properties this person may read
// and that fit a sentence (suitableProperty()).
export type OwnRecord = { pageId: string; rowId: string; fields: readonly Pick<Field, "id" | "name">[] };

const fold = (name: string) => name.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
// "{{ Name }}" at the end of a text: the same names as a template's.
const TYPED = /\{\{([^{}<>\n￼]{1,120})\}\}$/;
const LONGEST = 124;

export function typedProperty(text: string, fields: OwnRecord["fields"]): { length: number; fieldId: string } | null {
  const match = TYPED.exec(text);
  const name = match && fold(match[1]);
  const field = name ? fields.find((f) => fold(f.name) === name) : undefined;
  return match && field ? { length: match[0].length, fieldId: field.id } : null;
}

// The placeholder that ends at `end`, once `typed` stands there.
function placeholderBefore(state: EditorState, end: number, typed: string, record: OwnRecord) {
  const $end = state.doc.resolve(end);
  const { parent, parentOffset } = $end;
  if (!parent.isTextblock || parent.type.spec.code || (state.storedMarks || $end.marks()).some((mark) => mark.type.spec.code)) return null;
  const text = parent.textBetween(Math.max(0, parentOffset - LONGEST), parentOffset, undefined, "￼") + typed;
  const found = typedProperty(text, record.fields);
  if (!found) return null;
  const from = end + typed.length - found.length;
  if (from < $end.start()) return null;
  // All of it plain text: no code, no other element in between.
  let plain = true;
  state.doc.nodesBetween(from, end, (node) => {
    if (node.isInline && (!node.isText || node.marks.some((mark) => mark.type.spec.code))) plain = false;
  });
  // Braces of a formula being typed ("$\frac{{a}}…") are LaTeX.
  if (!plain || insideOpenDollarMath(text.slice(0, -found.length))) return null;
  return { ...found, from };
}

function convert(view: EditorView, record: OwnRecord) {
  const { state } = view;
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return;
  const end = selection.from;
  const found = placeholderBefore(state, end, "", record);
  const type = state.schema.nodes[RECORD_VALUE];
  if (!found || !type) return;
  const $from = state.doc.resolve(found.from);
  if (!$from.parent.canReplaceWith($from.index(), $from.index(), type)) return;
  const undo = yUndoPluginKey.getState(state)?.undoManager;
  undo?.stopCapturing();
  view.dispatch(state.tr.replaceWith(found.from, end, type.create({ href: recordValueHref(record), field: found.fieldId })).scrollIntoView());
  undo?.stopCapturing();
}

export const RecordValueInput = Extension.create<{ record: () => OwnRecord | null }>({
  name: "recordValueInput",
  addOptions() {
    return { record: () => null };
  },
  addProseMirrorPlugins() {
    const { record } = this.options;
    // The braces came in an IME composition (Android's keyboards): once it is over.
    let waiting = false;
    return [
      new Plugin({
        key: new PluginKey("recordValueInput"),
        props: {
          handleTextInput(view, from, to, text) {
            const own = text.endsWith("}") && view.editable ? record() : null;
            if (!own) return false;
            if (view.composing) {
              waiting = true;
              return false;
            }
            if (view.state.doc.resolve(from).parent !== view.state.doc.resolve(to).parent || !placeholderBefore(view.state, from, text, own)) return false;
            // The braces go into the text first, so that undo leaves them.
            view.dispatch(view.state.tr.insertText(text, from, to).scrollIntoView());
            convert(view, own);
            return true;
          },
          handleDOMEvents: {
            compositionend(view) {
              if (waiting)
                setTimeout(() => {
                  const own = record();
                  if (own && !view.isDestroyed && view.editable) convert(view, own);
                });
              waiting = false;
              return false;
            },
          },
        },
      }),
    ];
  },
});
