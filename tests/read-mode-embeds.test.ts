// Issue #67: reading mode locks linked databases and other embedded blocks
// in documents (a view preference on this device, not a permission).
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkedDatabaseAccess } from "../modules/databases/embed-access";
import { onEditableChange } from "../modules/editor-kit/ui/editor-editable";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

test("reading mode locks a linked database on a page one may edit", () => {
  const base = { role: "editor", locked: false, hostRole: "editor", hostLocked: false };
  assert.deepEqual(linkedDatabaseAccess({ ...base, editorEditable: true }), {
    reading: false,
    editable: true,
    viewEditable: true,
  });
  // Reading mode: the text is read-only although the page may be edited.
  assert.deepEqual(linkedDatabaseAccess({ ...base, editorEditable: false }), {
    reading: true,
    editable: false,
    viewEditable: false,
  });
  // Viewers of the source never edit records; locked sources neither.
  assert.equal(linkedDatabaseAccess({ ...base, role: "viewer", editorEditable: true }).editable, false);
  assert.equal(linkedDatabaseAccess({ ...base, locked: true, editorEditable: true }).editable, false);
  // Viewers of the host page keep what the source allows (not reading mode).
  const viewer = linkedDatabaseAccess({ ...base, hostRole: "viewer", editorEditable: false });
  assert.deepEqual(viewer, { reading: false, editable: true, viewEditable: false });
  const locked = linkedDatabaseAccess({ ...base, hostLocked: true, editorEditable: false });
  assert.deepEqual(locked, { reading: false, editable: true, viewEditable: false });
});

test("node views hear when the editor turns read-only", () => {
  class ReadingEditor extends Editor {
    override get isDestroyed() {
      return false;
    }
  }
  const editor = new ReadingEditor({ element: null, extensions: [StarterKit], content: { type: "doc", content: [{ type: "paragraph" }] } });
  const handlers = new Set<object>();
  const on = editor.on.bind(editor);
  const off = editor.off.bind(editor);
  editor.on = (event, fn) => {
    if (event === "update") handlers.add(fn);
    return on(event, fn);
  };
  editor.off = (event, fn) => {
    if (event === "update" && fn) handlers.delete(fn);
    return off(event, fn);
  };
  const heard: boolean[] = [];
  const stop = onEditableChange(editor, (editable) => heard.push(editable));
  const emit = () => editor.emit("update", { editor, transaction: editor.state.tr, appendedTransactions: [] });
  emit(); // an ordinary text change
  editor.setEditable(false, false);
  emit();
  emit();
  editor.setEditable(true, false);
  emit();
  assert.deepEqual(heard, [false, true]);
  stop();
  assert.equal(handlers.size, 0);
  editor.destroy();
});
