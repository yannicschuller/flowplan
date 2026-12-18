// Issue #67: reading mode locks linked databases and other embedded blocks
// in documents (a view preference on this device, not a permission). Since
// #1347 it locks a linked database's views only; its records stay editable
// for whoever may edit them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkedDatabaseAccess, readingAllows } from "../lib/embed-access";
import { onEditableChange } from "../components/editor-editable";
import type { Editor } from "@tiptap/core";

test("reading mode locks a linked database's views, not its records", () => {
  const base = { role: "editor", locked: false, hostRole: "editor", hostLocked: false };
  assert.deepEqual(linkedDatabaseAccess({ ...base, editorEditable: true }), {
    reading: false,
    editable: true,
    viewEditable: true,
  });
  // Reading mode: the text is read-only although the page may be edited;
  // the views stay as saved, the records editable (#1347).
  assert.deepEqual(linkedDatabaseAccess({ ...base, editorEditable: false }), {
    reading: true,
    editable: true,
    viewEditable: false,
  });
  // Reading mode never widens rights: viewers and locked sources still
  // cannot edit records.
  assert.equal(linkedDatabaseAccess({ ...base, role: "viewer", editorEditable: false }).editable, false);
  assert.equal(linkedDatabaseAccess({ ...base, locked: true, editorEditable: false }).editable, false);
  // Viewers of the source never edit records; locked sources neither.
  assert.equal(linkedDatabaseAccess({ ...base, role: "viewer", editorEditable: true }).editable, false);
  assert.equal(linkedDatabaseAccess({ ...base, locked: true, editorEditable: true }).editable, false);
  // Viewers of the host page keep what the source allows (not reading mode).
  const viewer = linkedDatabaseAccess({ ...base, hostRole: "viewer", editorEditable: false });
  assert.deepEqual(viewer, { reading: false, editable: true, viewEditable: false });
  const locked = linkedDatabaseAccess({ ...base, hostLocked: true, editorEditable: false });
  assert.deepEqual(locked, { reading: false, editable: true, viewEditable: false });
});

test("reading mode lets record changes through, never view changes (#1347)", () => {
  for (const action of ["row.update", "row.create", "row.delete", "rows.bulk", "row.schedule"]) assert.equal(readingAllows(action), true, action);
  for (const action of ["database.update", "row.move"]) assert.equal(readingAllows(action), false, action);
});

test("node views hear when the editor turns read-only", () => {
  const handlers = new Set<() => void>();
  const editor = {
    isEditable: true,
    isDestroyed: false,
    on: (_: string, fn: () => void) => handlers.add(fn),
    off: (_: string, fn: () => void) => handlers.delete(fn),
  };
  const heard: boolean[] = [];
  const stop = onEditableChange(editor as unknown as Editor, (editable) => heard.push(editable));
  const emit = () => handlers.forEach((fn) => fn());
  emit(); // an ordinary text change
  editor.isEditable = false;
  emit();
  emit();
  editor.isEditable = true;
  emit();
  assert.deepEqual(heard, [false, true]);
  stop();
  assert.equal(handlers.size, 0);
});
