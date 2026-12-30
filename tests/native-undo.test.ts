import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeUndoStep, undoKeyStep } from "../lib/native-undo";

const key = (key: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

test("which keys and input events undo and redo", () => {
  assert.equal(undoKeyStep(key("z", { metaKey: true })), "undo");
  assert.equal(undoKeyStep(key("z", { ctrlKey: true })), "undo");
  assert.equal(undoKeyStep(key("Z", { metaKey: true, shiftKey: true })), "redo");
  assert.equal(undoKeyStep(key("y", { ctrlKey: true })), "redo");
  assert.equal(undoKeyStep(key("z")), null);
  assert.equal(undoKeyStep(key("z", { metaKey: true, altKey: true })), null);
  assert.equal(nativeUndoStep("historyUndo"), "undo");
  assert.equal(nativeUndoStep("historyRedo"), "redo");
  assert.equal(nativeUndoStep("insertText"), null);
});
