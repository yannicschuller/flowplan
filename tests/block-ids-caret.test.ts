import { z } from "zod";
import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { Schema } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";

const win = new Window();
for (const key of ["window", "document", "Node", "getComputedStyle"] as const) {
  Object.assign(globalThis, { [key]: key === "window" ? win : win[key] });
}
after(() => win.happyDOM.close());

const { EditorView } = await import("@tiptap/pm/view");
const { blockIdsPlugin } = await import("../modules/document-model/block-ids-plugin");
const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "text*", attrs: { blockId: { default: null } }, toDOM: () => ["p", 0] },
    text: {},
  },
});

function pendingIds(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = new EditorView(document.body, {
    state: EditorState.create({ schema, plugins: [blockIdsPlugin()] }),
  });
  t.after(() => view.destroy());
  view.focus();
  view.dispatch(view.state.tr.insertText("Eingerückt"));
  // The browser moves the caret before it delivers selectionchange.
  const hold = (event: Event) => event.stopImmediatePropagation();
  document.addEventListener("selectionchange", hold, true);
  t.after(() => document.removeEventListener("selectionchange", hold, true));
  const text = view.dom.querySelector("p")!.firstChild!;
  return { view, text, selection: document.getSelection()! };
}

test("assigning a block id keeps an arrow-key move made before selectionchange", (t) => {
  const { view, text, selection } = pendingIds(t);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 10)));
  selection.collapse(text, 8);
  assert.equal(view.state.selection.$head.parentOffset, 9);
  t.mock.timers.tick(0);
  assert.ok(view.state.doc.firstChild!.attrs.blockId);
  assert.equal(view.state.selection.$head.parentOffset, 8);
  assert.equal(selection.focusOffset, 8);
});

test("assigning a block id includes pending DOM input and its new caret", (t) => {
  const { view, text, selection } = pendingIds(t);
  text.nodeValue += "!";
  selection.collapse(text, 11);
  assert.equal(view.state.doc.textContent, "Eingerückt");
  t.mock.timers.tick(0);
  assert.equal(view.state.doc.textContent, "Eingerückt!");
  assert.equal(view.state.selection.head, 12);
  assert.ok(view.state.doc.firstChild!.attrs.blockId);
});

test("a blurred editor keeps its node selection when the id arrives", (t) => {
  const { view, text, selection } = pendingIds(t);
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
  view.dom.blur();
  selection.collapse(text, 8);
  t.mock.timers.tick(0);
  assert.ok(view.state.doc.firstChild!.attrs.blockId);
  assert.ok(view.state.selection instanceof NodeSelection);
  assert.equal(view.hasFocus(), false);
});

test("ids wait for an active composition without reading unfinished input", (t) => {
  const { view, text, selection } = pendingIds(t);
  view.dom.dispatchEvent(new window.Event("compositionstart"));
  text.nodeValue += "あ";
  selection.collapse(text, 11);
  t.mock.timers.tick(0);
  assert.equal(view.state.doc.textContent, "Eingerückt");
  assert.equal(view.state.doc.firstChild!.attrs.blockId, null);
  view.dom.dispatchEvent(new window.Event("compositionend"));
  t.mock.timers.tick(200);
  assert.equal(view.state.doc.textContent, "Eingerücktあ");
  assert.ok(view.state.doc.firstChild!.attrs.blockId);
});

test("ids leave a deferred Android Backspace for ProseMirror to read first", (t) => {
  const { view, text, selection } = pendingIds(t);
  const domObserver = "domObserver" in view ? view.domObserver : undefined;
  if (!z.util.isObject(domObserver) || !(domObserver.flushSoon instanceof Function) || !(domObserver.forceFlush instanceof Function))
    throw new Error("Expected a ProseMirror DOM observer");
  domObserver.flushSoon();
  text.nodeValue = "Eingerück";
  selection.collapse(text, 9);
  t.mock.timers.tick(0);
  assert.equal(view.state.doc.firstChild!.attrs.blockId, null);
  domObserver.forceFlush();
  t.mock.timers.tick(200);
  assert.equal(view.state.doc.textContent, "Eingerück");
  assert.equal(view.state.selection.$head.parentOffset, 9);
  assert.ok(view.state.doc.firstChild!.attrs.blockId);
});
