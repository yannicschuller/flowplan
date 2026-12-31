import { test } from "node:test";
import assert from "node:assert/strict";
import { REDO_AFTER_KEYS_MS, editorCanRedo, keepNativeRedoAfterKeys, nativeUndoStep, undoKeyStep } from "../lib/native-undo";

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

// #1987: after an undo by key the browser gets its step once the keys rest,
// only while there is something to redo, and never while an IME composes.
test("the menu's redo after an undo by key: when it is prepared", async () => {
  const { Window } = await import("happy-dom");
  const window = new Window();
  const { Schema } = await import("@tiptap/pm/model");
  const { EditorState } = await import("@tiptap/pm/state");
  const { history, undo } = await import("@tiptap/pm/history");
  const schema = new Schema({ nodes: { doc: { content: "text*" }, text: {} } });
  let state = EditorState.create({ schema, plugins: [history()] });
  state = state.apply(state.tr.insertText("a"));
  const asked: string[] = [];
  const doc = window.document;
  const dom = doc.createElement("div");
  dom.setAttribute("contenteditable", "true");
  dom.tabIndex = 0;
  doc.body.append(dom);
  dom.focus();
  // The first thing keepNativeRedo() looks at.
  Object.defineProperty(doc, "defaultView", { get: () => (asked.push("prepared"), null) });
  const view = { get state() { return state; }, dom, composing: false, editable: true, isDestroyed: false } as unknown as Parameters<typeof keepNativeRedoAfterKeys>[0] & { composing: boolean };
  const rest = () => new Promise((done) => setTimeout(done, REDO_AFTER_KEYS_MS + 50));
  assert.equal(editorCanRedo(view), false);
  keepNativeRedoAfterKeys(view);
  await rest();
  assert.deepEqual(asked, [], "nothing to redo");
  undo(state, (tr) => (state = state.apply(tr)));
  assert.equal(editorCanRedo(view), true);
  (view as { composing: boolean }).composing = true;
  keepNativeRedoAfterKeys(view);
  await rest();
  assert.deepEqual(asked, [], "an IME composes");
  (view as { composing: boolean }).composing = false;
  keepNativeRedoAfterKeys(view);
  keepNativeRedoAfterKeys(view);
  assert.deepEqual(asked, [], "not in the keystroke");
  await rest();
  assert.deepEqual(asked, ["prepared"], "once");
});
