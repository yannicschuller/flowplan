import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { Window } from "happy-dom";
import { openTaskPopover } from "../modules/editor-kit/task-popover";

test("task edits follow the original block through insertions and cut/paste, and stop after deletion", async () => {
  const win = new Window();
  const schema = new Schema({ nodes: {
    doc: { content: "(taskItem | table)*" },
    table: { content: "cell+", toDOM: () => ["div", 0] },
    cell: { content: "taskItem+", toDOM: () => ["div", 0] },
    taskItem: { toDOM: () => ["div"], attrs: { due: { default: null }, blockId: { default: null } } },
    text: {},
  } });
  const task = (blockId: string) => schema.nodes.taskItem.create({ blockId });
  const globals = (["window", "document", "MutationObserver"] as const).filter((key) => !(key in globalThis));
  for (const key of globals) Object.assign(globalThis, { [key]: key === "window" ? win : win[key] });
  let view: EditorView | undefined;
  try {
    view = new EditorView(null, { state: EditorState.create({ doc: schema.nodes.doc.create(null, [task("original")]) }) });
    const anchor = document.createElement("button");
    const dialog = openTaskPopover(view, 0, anchor, { className: "task-due-popover", label: "Date", width: 300 });
    assert.ok(dialog);
    view.dispatch(view.state.tr.insert(0, task("sibling")));
    dialog.patch({ due: "2026-12-11" });
    assert.equal(view.state.doc.child(0).attrs.due, null);
    assert.equal(view.state.doc.child(1).attrs.due, "2026-12-11");
    view.dispatch(view.state.tr.delete(1, 2));
    const pasted = schema.nodes.table.create(null, schema.nodes.cell.create(null, task("original")));
    view.dispatch(view.state.tr.insert(1, pasted));
    dialog.patch({ due: "2026-12-12" });
    assert.equal(view.state.doc.child(1).child(0).child(0).attrs.due, "2026-12-12");
    view.dispatch(view.state.tr.replaceWith(1, 1 + pasted.nodeSize, [task("original"), task("original")]));
    dialog.patch({ due: "2026-12-13" });
    assert.equal(view.state.doc.child(1).attrs.due, null);
    assert.equal(view.state.doc.child(2).attrs.due, null);
    view.dispatch(view.state.tr.delete(1, 3));
    dialog.patch({ due: "2026-12-14" });
    assert.equal(view.state.doc.child(0).attrs.due, null);
    dialog.finish(false);
    assert.equal(win.document.querySelector("[role=dialog]"), null);
  } finally {
    view?.destroy();
    for (const key of globals) Reflect.deleteProperty(globalThis, key);
    await win.happyDOM.close();
  }
});
